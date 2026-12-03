import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Download, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import PageActions from '@/components/shell/PageActions';
import { SearchBox, ToolButton } from '@/components/shell/ui';
import { Section } from '@/components/ludots/ui';
import { base44 } from '@/api/base44Client';
import { ALIGNMENT_ROWS, STAGES, STATUS_KEYS, STATUS_LABEL, STATUS_TITLES, stageOf, summarizeAlignment } from '@/lib/runtime/alignmentMatrix';
import { FIXTURE_NAMES, loadAllFixtures, runFixture } from '@/lib/runtime/runFixture';
import { buildGasRuntimeFiles } from '@/lib/runtime/gasRuntimeExport';
import { buildSchemaInputsFromRecords } from '@/lib/runtime/attributeRecordAdapter';
import { downloadRuntimeJson } from '@/lib/runtime/ludotsRuntimeExport';

const CHIP_TONE = {
  y: 'text-green-400 bg-green-600/10 border-green-700/40',
  p: 'text-amber-300 bg-amber-600/10 border-amber-700/40',
  n: 'text-gray-600 bg-[#0D0F14] border-[#2A2E37]',
};
const STAGE_TONE = {
  L0: 'text-gray-500 border-[#2A2E37] bg-[#0D0F14]',
  L1: 'text-sky-300 border-sky-700/40 bg-sky-600/10',
  L2: 'text-cyan-300 border-cyan-700/40 bg-cyan-600/10',
  L3: 'text-purple-300 border-purple-700/40 bg-purple-600/10',
  L4: 'text-amber-300 border-amber-700/40 bg-amber-600/10',
  done: 'text-green-400 border-green-700/40 bg-green-600/10',
};
const ISSUE_TONE = { error: 'text-red-400', warning: 'text-amber-300', info: 'text-sky-300' };
const ISSUE_ICON = { error: AlertTriangle, warning: AlertTriangle, info: Info };

const Chip = ({ value }) => (
  <span className={`inline-flex items-center justify-center min-w-[44px] px-1.5 py-0.5 rounded border text-[10px] ${CHIP_TONE[value]}`}>{STATUS_LABEL[value]}</span>
);

const Badge = ({ stage }) => (
  <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono ${STAGE_TONE[stage.id]}`}>{stage.id === 'done' ? '已对齐' : stage.id}</span>
);

const Panel = ({ title, right, children }) => (
  <div className="border border-[#2A2E37] rounded-lg bg-[#15171C] p-3 space-y-2">
    <div className="flex items-center justify-between">
      <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">{title}</h3>
      {right}
    </div>
    {children}
  </div>
);

const IssueList = ({ issues, limit = 60 }) => (
  <div className="max-h-64 overflow-auto space-y-1 text-[11px]">
    {issues.slice(0, limit).map((item, index) => {
      const Icon = ISSUE_ICON[item.severity] || Info;
      return (
        <div key={index} className="flex gap-1.5">
          <Icon className={`w-3 h-3 mt-0.5 shrink-0 ${ISSUE_TONE[item.severity] || 'text-gray-400'}`} />
          <div className="min-w-0">
            <span className="font-mono text-[10px] text-gray-500">{item.field_path}</span>
            <span className="text-gray-300"> {item.message}</span>
            {item.fix && <span className="text-gray-500"> · {item.fix}</span>}
          </div>
        </div>
      );
    })}
    {issues.length > limit && <div className="text-gray-600">还有 {issues.length - limit} 条没有显示</div>}
  </div>
);

/**
 * 对齐矩阵。逐个引擎配置文件登记 LudotsJS 侧的覆盖状态，是「LudotsJS 与 Ludots C# 完全对齐」的进度表。
 * 自检跑的是共享夹具：C# 的测试读同一批文件，两边结果必须一致。
 */
export default function AlignmentMatrixPage() {
  const summary = useMemo(() => summarizeAlignment(), []);
  const areas = useMemo(() => [...new Set(ALIGNMENT_ROWS.map((row) => row.area))].sort((a, b) => a.localeCompare(b, 'zh')), []);
  const [area, setArea] = useState('all');
  const [stage, setStage] = useState('all');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [check, setCheck] = useState({ status: 'idle', results: [] });
  const [exportState, setExportState] = useState({ status: 'idle', issues: [], result: null });

  const { data: attributes = [] } = useQuery({ queryKey: ['attributes'], queryFn: () => base44.entities.Attribute.list(), initialData: [] });
  const { data: dataGraphs = [] } = useQuery({ queryKey: ['dataGraphs'], queryFn: () => base44.entities.DataGraph.list(), initialData: [] });
  const { data: effects = [] } = useQuery({ queryKey: ['effects'], queryFn: () => base44.entities.Effect.list(), initialData: [] });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ALIGNMENT_ROWS.filter((row) => {
      if (area !== 'all' && row.area !== area) return false;
      if (stage !== 'all' && stageOf(row.status).id !== stage) return false;
      if (verifiedOnly && !row.verified) return false;
      if (!q) return true;
      return `${row.path} ${row.jsEntity} ${row.editor || ''} ${row.note}`.toLowerCase().includes(q);
    });
  }, [area, stage, verifiedOnly, search]);

  const runSelfCheck = async () => {
    setCheck({ status: 'running', results: [] });
    try {
      const fixtures = await loadAllFixtures();
      const results = fixtures.map((fixture) => {
        const start = performance.now();
        const result = runFixture(fixture);
        return { name: fixture.name, title: fixture.title, ok: result.ok, error: result.error ? result.error.message : null, ms: performance.now() - start };
      });
      setCheck({ status: 'done', results });
    } catch (error) {
      setCheck({ status: 'done', results: [], failure: error.message });
    }
  };

  // Attribute 实体已经是合同形状，经适配器归一后直接喂给导出器；图记录由导出器自己转换。
  const tryExport = () => {
    const { definitions } = buildSchemaInputsFromRecords(attributes, dataGraphs);
    const result = buildGasRuntimeFiles({ attributes: definitions, graphs: dataGraphs, effects });
    setExportState({ status: 'done', issues: [...result.issues], result });
  };

  const passed = check.results.filter((item) => item.ok).length;
  const selected = stage === 'all' ? null : STAGES.find((item) => item.id === stage);

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0D0F14] text-[#e5e5e5]">
      <PageActions>
        <SearchBox value={search} onChange={setSearch} placeholder="搜索配置文件、实体、页面…" />
      </PageActions>
      <div className="flex-1 overflow-auto p-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
          {STAGES.map((item) => {
            const count = summary.byStage[item.id] || 0;
            const active = stage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setStage(active ? 'all' : item.id)}
                title={item.requirement}
                className={`text-left border rounded-lg p-2.5 transition-colors ${active ? 'border-[#D97706] bg-[#D97706]/10' : 'border-[#2A2E37] bg-[#15171C] hover:border-[#D97706]/50'}`}
              >
                <div className="flex items-baseline justify-between">
                  <span className={`text-[10px] font-mono font-semibold ${STAGE_TONE[item.id].split(' ')[0]}`}>{item.id === 'done' ? '完成' : item.id}</span>
                  <span className="text-lg font-bold text-white">{count}</span>
                </div>
                <div className="text-[11px] text-gray-400">{item.title}</div>
              </button>
            );
          })}
        </div>
        <div className="text-[11px] text-gray-500">
          共 {summary.total} 行：引擎现有的 107 种配置文件，加上合同新增的 GAS/attributes.json。
          其中 {summary.verified} 行逐文件核对过引擎 loader 和 JS 代码，其余按实体名做了初步对应，标着「待核实」。
          {selected && <> 正在看「{selected.title}」：{selected.requirement}。</>}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Panel
            title="自检 · 共享夹具"
            right={<ToolButton icon={Play} onClick={runSelfCheck} disabled={check.status === 'running'}>{check.status === 'running' ? '运行中…' : '运行自检'}</ToolButton>}
          >
            <div className="text-[11px] text-gray-500">跑 src/lib/runtime/fixtures/gas 下的 {FIXTURE_NAMES.length} 个夹具。C# 的测试读同一批文件，两边结果必须一致。</div>
            {check.status === 'done' && check.failure && <div className="text-xs text-red-400">夹具没有加载成功：{check.failure}</div>}
            {check.status === 'done' && !check.failure && (
              <>
                <div className={`text-xs font-semibold ${passed === check.results.length ? 'text-green-400' : 'text-red-400'}`}>
                  {passed} / {check.results.length} 通过
                </div>
                <div className="max-h-56 overflow-auto space-y-1">
                  {check.results.map((item) => (
                    <div key={item.name} className="text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className={item.ok ? 'text-green-400' : 'text-red-400'}>{item.ok ? '✔' : '✖'}</span>
                        <span className="font-mono text-[10px] text-gray-400">{item.name}</span>
                        <span className="text-gray-500 ml-auto">{item.ms.toFixed(1)} ms</span>
                      </div>
                      <div className="text-gray-400 pl-5">{item.title}</div>
                      {item.error && <div className="text-red-300 pl-5">{item.error}</div>}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Panel>

          <Panel
            title="试导出 · 用当前数据走一遍合同导出"
            right={<ToolButton icon={Download} onClick={tryExport}>试导出</ToolButton>}
          >
            <div className="text-[11px] text-gray-500">把现有的属性、数据图、效果按合同格式导出成 GAS/attributes.json、graphs.json、effects.json。属性还是旧形状，会先导入；不合法的地方会阻断导出并列出来。</div>
            {exportState.status === 'done' && (
              <>
                {exportState.result.blocked
                  ? <div className="text-xs font-semibold text-red-400">导出被阻断，共 {exportState.issues.filter((item) => item.severity === 'error').length} 处错误。这些就是对齐当前要还的债。</div>
                  : (
                    <div className="text-xs font-semibold text-green-400">
                      可以导出：{exportState.result.summary.attributes} 个属性、{exportState.result.summary.graphs} 张图、{exportState.result.summary.effects} 个效果；引擎需要新增 {exportState.result.extensionOps.length} 个 op。
                    </div>
                  )}
                {exportState.issues.length > 0 && <IssueList issues={exportState.issues} />}
                {!exportState.result.blocked && Object.entries(exportState.result.files).map(([path, content]) => (
                  <div key={path} className="flex items-center gap-2">
                    <button
                      className="text-[11px] px-2 py-1 rounded bg-[#D97706] hover:bg-[#B45309] text-black font-semibold disabled:opacity-40"
                      onClick={() => downloadRuntimeJson(path.split('/').pop(), content)}
                    >
                      下载 {path}
                    </button>
                  </div>
                ))}
              </>
            )}
          </Panel>
        </div>

        <Section
          title="逐文件状态"
          right={(
            <div className="flex items-center gap-2">
              <select value={area} onChange={(e) => setArea(e.target.value)} className="h-7 bg-[#0D0F14] border border-[#2A2E37] text-xs rounded px-2">
                <option value="all">全部领域</option>
                {areas.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-[11px] text-gray-400 cursor-pointer">
                <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
                只看已核实
              </label>
              <span className="text-[11px] text-gray-600">{rows.length} 行</span>
            </div>
          )}
        >
          <div className="border border-[#2A2E37] rounded-lg overflow-hidden">
            <table className="w-full text-[11px]">
              <thead className="bg-[#0D0F14] text-gray-500 sticky top-0">
                <tr>
                  <th className="text-left font-medium px-2 py-1.5">引擎文件</th>
                  <th className="text-left font-medium px-2 py-1.5">阶段</th>
                  {STATUS_KEYS.map((key) => <th key={key} className="text-left font-medium px-2 py-1.5">{STATUS_TITLES[key]}</th>)}
                  <th className="text-left font-medium px-2 py-1.5">JS 实体 · 页面</th>
                  <th className="text-left font-medium px-2 py-1.5">说明</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const item = stageOf(row.status);
                  return (
                    <tr key={row.path} className="border-t border-[#2A2E37] hover:bg-[#1A1D24]">
                      <td className="px-2 py-1.5 font-mono text-[#E2D8B3] whitespace-nowrap">{row.path}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap"><Badge stage={item} /></td>
                      {STATUS_KEYS.map((key) => <td key={key} className="px-2 py-1.5"><Chip value={row.status[key]} /></td>)}
                      <td className="px-2 py-1.5 text-gray-400">
                        <div>{row.jsEntity}</div>
                        {row.editor && <div className="text-gray-600">{row.editor}</div>}
                      </td>
                      <td className="px-2 py-1.5 text-gray-500">
                        {row.note}
                        {!row.verified && <span className="ml-1 inline-flex items-center gap-1 text-[10px] text-amber-300/70"><ShieldCheck className="w-3 h-3" />待核实</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
    </div>
  );
}
