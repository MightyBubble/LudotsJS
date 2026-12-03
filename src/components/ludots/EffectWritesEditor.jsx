import { Plus, Trash2 } from 'lucide-react';
import { Field, NumberField, Section, SelectField } from './ui';

/** 写入操作按目标属性的模式分：Direct 属性写当前值，Computed 属性写底数。 */
export const WRITE_OPS_FOR_MODE = Object.freeze({ Direct: ['AddCurrent', 'SetCurrent'], Computed: ['AddBase', 'SetBase'] });
const ALL_WRITE_OPS = ['AddCurrent', 'SetCurrent', 'AddBase', 'SetBase'];
const SOURCE_KINDS = [
  { value: 'const', label: '常量 const' },
  { value: 'configKey', label: '效果配置参数 configKey' },
  { value: 'graph', label: '幅度图 graph' },
];

const kindOf = (source) => (typeof source?.configKey === 'string' ? 'configKey' : typeof source?.graph === 'string' ? 'graph' : 'const');

/**
 * 效果的 writes[]：提交点（以及周期效果的每个周期拍）对属性的一次写入。
 * 每条 = 目标属性 + 操作（随属性模式给出合法项）+ 幅度来源（常量 / 效果的配置参数 / 幅度图）。
 */
export default function EffectWritesEditor({ draft, patch, refs, graphCandidates }) {
  const writes = draft.writes || [];
  const setWrites = (next) => patch({ writes: next });
  const patchRow = (index, merge) => setWrites(writes.map((row, i) => (i === index ? { ...row, ...merge } : row)));
  const modeOf = (attribute) => refs.attributes.find((a) => a.attribute_id === attribute)?.mode;
  const numericParamKeys = Object.entries(draft.configParams || {})
    .filter(([, param]) => ['Float', 'Int'].includes(param?.type) && typeof param?.value === 'number')
    .map(([key]) => ({ value: key, label: key }));
  const magnitudeGraphs = (graphCandidates?.magnitude || []).filter((entry) => entry.ok).map((entry) => ({ value: entry.id, label: entry.label }));
  // 新加的写入默认指向第一个属性，操作跟着它的模式走。
  const defaultAttribute = refs.attributes[0]?.attribute_id || '';
  const addWrite = () => setWrites([...writes, { attribute: defaultAttribute, op: (WRITE_OPS_FOR_MODE[modeOf(defaultAttribute)] || ALL_WRITE_OPS)[0], source: { const: 0 } }]);

  return (
    <Section
      title="属性写入 writes · 提交时（周期效果：每个周期拍）写一次"
      right={<button onClick={addWrite} className="flex items-center gap-1 text-xs text-[#E2D8B3]"><Plus className="w-3 h-3" />添加</button>}
    >
      {writes.length === 0 && <p className="text-[11px] text-gray-600">未配置</p>}
      {writes.map((write, index) => {
        const mode = modeOf(write.attribute);
        const ops = WRITE_OPS_FOR_MODE[mode] || ALL_WRITE_OPS;
        const kind = kindOf(write.source);
        return (
          <div key={index} className="border border-[#2A2E37] rounded p-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-gray-500">写入 {index + 1}{mode ? ` · ${mode === 'Direct' ? '直写当前值' : '改底数'}` : ' · 先选目标属性'}</span>
              <button onClick={() => setWrites(writes.filter((_, i) => i !== index))} className="text-gray-500 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
            <div className="grid gap-2 md:grid-cols-4">
              <SelectField
                label="目标属性 attribute"
                value={write.attribute}
                options={refs.attributes.map((a) => ({ value: a.attribute_id, label: `${a.name && a.name !== a.attribute_id ? `${a.name} ` : ''}${a.attribute_id}${a.mode ? ` · ${a.mode}` : ''}` }))}
                onChange={(attribute) => {
                  // 换了属性，操作要跟着属性模式走：Direct 写 Current，Computed 写 Base。
                  const nextOps = WRITE_OPS_FOR_MODE[modeOf(attribute)] || ALL_WRITE_OPS;
                  patchRow(index, { attribute, op: nextOps.includes(write.op) ? write.op : nextOps[0] });
                }}
              />
              <SelectField label="操作 op" value={write.op} options={ops.map((op) => ({ value: op, label: op }))} onChange={(op) => patchRow(index, { op })} />
              <SelectField label="幅度来源" value={kind} options={SOURCE_KINDS} onChange={(next) => patchRow(index, { source: next === 'const' ? { const: 0 } : next === 'configKey' ? { configKey: numericParamKeys[0]?.value || '' } : { graph: magnitudeGraphs[0]?.value || '' } })} />
              {kind === 'const' && <NumberField label="常量值 const" value={write.source?.const} onChange={(value) => patchRow(index, { source: { const: value ?? 0 } })} />}
              {kind === 'configKey' && (
                <SelectField
                  label="配置参数 configKey"
                  value={write.source?.configKey}
                  options={numericParamKeys.some((option) => option.value === write.source?.configKey) ? numericParamKeys : [...(write.source?.configKey ? [{ value: write.source.configKey, label: `${write.source.configKey} · 未声明` }] : []), ...numericParamKeys]}
                  onChange={(configKey) => patchRow(index, { source: { configKey } })}
                  hint={numericParamKeys.length ? undefined : '效果还没有数值型的 configParams，先在「能力块」里声明'}
                />
              )}
              {kind === 'graph' && (
                <SelectField
                  label="幅度图 graph"
                  value={write.source?.graph}
                  options={magnitudeGraphs.some((option) => option.value === write.source?.graph) ? magnitudeGraphs : [...(write.source?.graph ? [{ value: write.source.graph, label: `${write.source.graph} · 找不到，或不是可用的幅度图` }] : []), ...magnitudeGraphs]}
                  onChange={(graph) => patchRow(index, { source: { graph } })}
                  hint={magnitudeGraphs.length ? undefined : '还没有能用的幅度图（用途 = 曲线 / 幅度 的数据图），先在数据图编辑器里画'}
                />
              )}
            </div>
            <Field label="导出后的样子">
              <code className="block font-mono text-[10px] text-gray-500 break-all">{JSON.stringify({ attribute: write.attribute, op: write.op, source: write.source })}</code>
            </Field>
          </div>
        );
      })}
    </Section>
  );
}
