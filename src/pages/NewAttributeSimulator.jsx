import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Activity, Calculator, Play, Plus, RotateCcw, Trash2, X } from "lucide-react";
import EffectSelect from "@/components/ludots/EffectSelect";
import GameplayTagSelect from "@/components/ludots/GameplayTagSelect";
import { runGasSandbox, configKeysOfGraph } from "@/lib/runtime/gasSandbox";

const q = (key, fn) => ({ queryKey: [key], queryFn: fn, initialData: [] });
const newKey = () => Math.random().toString(36).slice(2, 9);
const RESULT_LABEL = { accepted: "已施加", rejected: "被拒绝", instant: "即时执行", expired: "已施加，当拍到期" };

/** 一条施加意图里作者可以填的配置参数：效果填它声明的，修饰器填它幅度图里读到的。 */
function configKeysFor(row, records) {
  if (row.kind === "effect") {
    const effect = records.effects.find((item) => item.effect_id === row.id);
    return Object.entries(effect?.configParams || {}).filter(([, param]) => param?.type === "Float" || param?.type === "Int").map(([key]) => key);
  }
  const modifier = records.modifierDefinitions.find((item) => item.modifier_name === row.id);
  if (modifier?.source_kind !== "graph") return [];
  return configKeysOfGraph(records.dataGraphs.find((graph) => graph.graph_id === modifier.magnitude_graph_id));
}

const IssueList = ({ issues, className = "" }) => (
  <div className={`space-y-0.5 text-xs font-mono ${className}`}>
    {issues.map((item, index) => (
      <div key={index} className={item.severity === "error" ? "text-destructive" : "text-amber-500"}>
        {item.field_path}: {item.message}{item.fix ? `（${item.fix}）` : ""}
      </div>
    ))}
  </div>
);

export default function NewAttributeSimulatorPage() {
  const list = (entity) => () => base44.entities[entity].list();
  const { data: attributes = [] } = useQuery(q("attributes", list("Attribute")));
  const { data: modifierDefinitions = [] } = useQuery(q("modifierDefinitions", list("ModifierDefinition")));
  const { data: dataGraphs = [] } = useQuery(q("dataGraphs", list("DataGraph")));
  const { data: effects = [] } = useQuery(q("effects", list("Effect")));
  const { data: gameplayTags = [] } = useQuery(q("gameplayTags", list("GameplayTag")));

  const [base, setBase] = useState({});
  const [tags, setTags] = useState({});
  const [extraTags, setExtraTags] = useState([]);
  const [applications, setApplications] = useState([]);
  const [ticks, setTicks] = useState(0);

  const records = useMemo(() => ({ attributes, dataGraphs, effects, modifierDefinitions }), [attributes, dataGraphs, effects, modifierDefinitions]);
  const simulation = useMemo(
    () => runGasSandbox(records, { base, tags, ticks, applications }),
    [records, base, tags, ticks, applications],
  );

  // 标签面板：公式和效果实际用到的标签，加上作者手动加进来的。
  const tagPaths = useMemo(() => {
    const used = simulation.tagPaths || [];
    return [...new Set([...used, ...extraTags, ...Object.keys(tags)])].sort();
  }, [simulation.tagPaths, extraTags, tags]);

  const patchApplication = (key, patch) => setApplications((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const removeApplication = (key) => setApplications((rows) => rows.filter((row) => row.key !== key));
  const handleReset = () => { setBase({}); setTags({}); setExtraTags([]); setApplications([]); setTicks(0); };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calculator className="w-5 h-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">GAS 沙盘</h1>
            <p className="text-xs text-muted-foreground">施加效果、叠层、改配置参数、逐拍推进——规则和引擎同一套（bitECS + 与 C# 对齐的效果运行时），同样的输入永远得到同样的结果</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground flex items-center gap-2">
            已推进
            <Input type="number" min={0} className="h-8 w-20 text-xs font-mono" value={ticks} onChange={(e) => setTicks(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
            拍
          </label>
          <Button size="sm" variant="outline" onClick={() => setTicks((n) => n + 1)}><Play className="w-4 h-4 mr-1" /> +1 拍</Button>
          <Button size="sm" variant="outline" onClick={() => setTicks((n) => n + 10)}>+10 拍</Button>
          <Button size="sm" variant="outline" onClick={handleReset}><RotateCcw className="w-4 h-4 mr-1" /> 重置</Button>
        </div>
      </div>

      {simulation.ok === false && simulation.issues.length > 0 && (
        <div className="p-4 rounded-md border border-destructive/40 bg-destructive/10 text-destructive text-sm space-y-1">
          <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="w-4 h-4" /> 整包编不过，沙盘不运行。先修掉这些问题：</div>
          <IssueList issues={simulation.issues} />
        </div>
      )}
      {simulation.empty && <div className="text-sm text-muted-foreground py-12 text-center">还没有属性记录，请先在「属性定义」页面创建属性。</div>}

      {simulation.ok && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <div className="rounded-lg border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">属性结算结果</h2>
                <span className="text-xs font-mono text-muted-foreground flex items-center gap-1"><Activity className="w-3.5 h-3.5" />{simulation.elapsedMs.toFixed(3)} ms</span>
              </div>
              <div className="space-y-2">
                {simulation.rows.map((row) => {
                  const override = base[row.attribute_id];
                  return (
                    <div key={row.attribute_id} className="grid grid-cols-12 items-center gap-2 text-sm border-b pb-2 last:border-0">
                      <div className="col-span-4">
                        <div className="font-medium">{row.name}</div>
                        <div className="text-xs text-muted-foreground font-mono">{row.attribute_id} · {row.mode}</div>
                      </div>
                      <div className="col-span-4">
                        <label className="text-[11px] text-muted-foreground block">{row.mode === "Computed" ? "Base 底数" : "初始 Current"}</label>
                        <Input
                          type="number"
                          className="h-8 text-xs font-mono"
                          value={override ?? row.default_base_value ?? 0}
                          onChange={(e) => setBase({ ...base, [row.attribute_id]: e.target.value === "" ? undefined : Number(e.target.value) })}
                        />
                      </div>
                      <div className="col-span-4 text-right">
                        <div className="text-[11px] text-muted-foreground">{row.mode === "Computed" ? "Base" : "约束后"}</div>
                        <div className="text-base font-mono font-semibold">{row.current}</div>
                        {row.mode === "Computed" && <div className="text-[11px] font-mono text-muted-foreground">底数 {row.base} · 加成 {row.current - row.base >= 0 ? "+" : ""}{row.current - row.base}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-lg border p-4 space-y-2">
              <h2 className="text-sm font-semibold">生效中的效果（{simulation.activeEffects.length}）</h2>
              {simulation.activeEffects.length === 0 && <div className="text-xs text-muted-foreground">没有生效中的持续效果</div>}
              {simulation.activeEffects.map((effect) => (
                <div key={effect.instanceId} className="flex items-center justify-between gap-3 text-xs border-b last:border-0 py-1.5">
                  <span className="font-mono truncate">{effect.id}</span>
                  <span className="text-muted-foreground whitespace-nowrap">
                    {effect.lifetime} · {effect.stacks} 层
                    {effect.lifetime === "After" && ` · 剩 ${effect.remainingTicks}/${effect.totalTicks} 拍`}
                    {effect.periodTicks > 0 && ` · 每 ${effect.periodTicks} 拍执行`}
                    {effect.grantedTags.length > 0 && ` · 授予 ${effect.grantedTags.join("、")}`}
                  </span>
                </div>
              ))}
            </div>

            <div className="rounded-lg border p-4 space-y-2">
              <h2 className="text-sm font-semibold">属性变化事件（{simulation.events.length}）</h2>
              {simulation.events.length === 0 && <div className="text-xs text-muted-foreground">这段时间里没有属性变化事件</div>}
              {simulation.events.map((event, index) => (
                <div key={index} className="flex items-center justify-between bg-muted/50 px-2 py-1 rounded text-xs font-mono">
                  <span>第 {event.tick} 拍 · {event.eventTag}{event.ruleName ? `（${event.ruleName}）` : ""}</span>
                  <span>{event.attr}: {event.oldVal} → {event.newVal}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg border p-4 space-y-3">
              <h2 className="text-sm font-semibold">施加</h2>
              {applications.map((row) => {
                const entry = simulation.applications.find((item) => item.row.key === row.key);
                const errors = entry?.issues || [];
                const counts = (entry?.results || []).reduce((map, item) => ({ ...map, [item]: (map[item] || 0) + 1 }), {});
                return (
                  <div key={row.key} className="space-y-2 p-2 rounded border text-xs">
                    <div className="flex items-center justify-between gap-2">
                      {row.kind === "effect"
                        ? <EffectSelect label="效果" value={row.id} effects={effects} onChange={(id) => patchApplication(row.key, { id, config: {} })} />
                        : <ModifierSelect value={row.id} modifiers={modifierDefinitions} onChange={(id) => patchApplication(row.key, { id, config: {} })} />}
                      <button type="button" aria-label="移除这条施加" className="text-muted-foreground hover:text-destructive mt-4" onClick={() => removeApplication(row.key)}><Trash2 className="w-4 h-4" /></button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-muted-foreground">施加次数
                        <Input type="number" min={1} className="h-7 mt-0.5 text-xs font-mono" value={row.times} onChange={(e) => patchApplication(row.key, { times: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
                      </label>
                      <label className="text-[11px] text-muted-foreground">第几拍施加
                        <Input type="number" min={0} className="h-7 mt-0.5 text-xs font-mono" value={row.atTick} onChange={(e) => patchApplication(row.key, { atTick: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                      </label>
                    </div>
                    {configKeysFor(row, records).map((key) => (
                      <label key={key} className="text-[11px] text-muted-foreground block">配置参数 {key}
                        <Input type="number" className="h-7 mt-0.5 text-xs font-mono" value={row.config?.[key] ?? ""} placeholder="不填就用模板里的值" onChange={(e) => patchApplication(row.key, { config: { ...row.config, [key]: e.target.value === "" ? undefined : Number(e.target.value) } })} />
                      </label>
                    ))}
                    {entry?.results && Object.keys(counts).length > 0 && (
                      <div className="flex gap-2 flex-wrap">
                        {Object.entries(counts).map(([kind, count]) => (
                          <span key={kind} className={`px-1.5 py-0.5 rounded font-mono ${kind === "rejected" ? "bg-amber-500/15 text-amber-500" : "bg-emerald-500/15 text-emerald-600"}`}>{RESULT_LABEL[kind]} × {count}</span>
                        ))}
                      </div>
                    )}
                    <IssueList issues={errors} />
                  </div>
                );
              })}
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setApplications((rows) => [...rows, { key: newKey(), kind: "effect", id: effects[0]?.effect_id || "", times: 1, atTick: 0, config: {} }])}><Plus className="w-4 h-4 mr-1" /> 施加效果</Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setApplications((rows) => [...rows, { key: newKey(), kind: "modifier", id: modifierDefinitions.find((item) => item.is_active !== false)?.modifier_name || "", times: 1, atTick: 0, config: {} }])}><Plus className="w-4 h-4 mr-1" /> 单挂修饰器</Button>
              </div>
              <p className="text-[11px] text-muted-foreground">单挂修饰器 = 把一条修饰器定义包成一条无限期、不限层的效果，施加次数就是层数。</p>
            </div>

            <div className="rounded-lg border p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">标签计数</h2>
                <GameplayTagSelect label="添加标签" value="" tags={gameplayTags} onChange={(path) => path && setExtraTags((list) => (list.includes(path) ? list : [...list, path]))} />
              </div>
              {tagPaths.length === 0 && <div className="text-xs text-muted-foreground">公式和效果都没有用到标签</div>}
              {tagPaths.map((path) => (
                <div key={path} className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono truncate">{path}</span>
                  <Input type="number" min={0} className="w-20 h-7 text-xs font-mono" value={tags[path] ?? 0} onChange={(e) => setTags({ ...tags, [path]: e.target.value === "" ? undefined : Number(e.target.value) })} />
                  {extraTags.includes(path) && !simulation.usedTagPaths?.includes(path) && (
                    <button type="button" aria-label={`从面板移除 ${path}`} className="text-muted-foreground hover:text-destructive" onClick={() => { setExtraTags((list) => list.filter((item) => item !== path)); setTags(({ [path]: _, ...rest }) => rest); }}><X className="w-3.5 h-3.5" /></button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ModifierSelect({ value, modifiers, onChange }) {
  const options = modifiers.filter((item) => item.modifier_name).sort((a, b) => a.modifier_name.localeCompare(b.modifier_name));
  return (
    <div className="min-w-0 flex-1">
      <label className="text-[11px] text-gray-400 mb-1 block">修饰器</label>
      <select aria-label="修饰器" className="w-full h-8 rounded-md border border-input bg-[#0D0F14] px-2 text-xs text-[#e5e5e5]" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">未选择</option>
        {options.map((item) => <option key={item.modifier_name} value={item.modifier_name} disabled={item.is_active === false}>{item.modifier_name}{item.is_active === false ? "（已停用）" : ""}</option>)}
      </select>
    </div>
  );
}
