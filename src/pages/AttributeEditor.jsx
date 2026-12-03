import { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Save, Trash2, Plus, CheckCircle2, AlertTriangle } from "lucide-react";
import RecordWorkspace from "@/components/ludots/RecordWorkspace";
import { Section, Field, SelectField, NumberField, TextField } from "@/components/ludots/ui";
import GraphPicker from "@/components/ludots/GraphPicker";
import useGraphCandidates from "@/components/ludots/useGraphCandidates";
import GameplayTagSelect from "@/components/ludots/GameplayTagSelect";
import { compileDefinitions } from "@/lib/gas/definitions";
import { STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from "@/lib/runtime/coreGraphs";
import { normalizeAttributeRecord, buildSchemaInputsFromRecords, attributeDraftToRecord } from "@/lib/runtime/attributeRecordAdapter";

const newDraft = (attribute_id, name, mode) => ({
  attribute_id,
  name,
  description: "",
  mode,
  default_base_value: mode === "Direct" ? 100 : 0,
  channels: mode === "Computed" ? { ...STANDARD_CHANNELS } : {},
  calc_graph_id: mode === "Computed" ? STANDARD_STAT_GRAPH_ID : "",
  variants: {},
  constraints: { min: null, max: null, clamp_graph_id: "" },
  events: { on_change: "", rules: [] },
});

// 约束上下限在草稿里是 { const: 数值 } 或 { attribute: 属性ID }；界面把它拆成「种类 + 值」。
const boundView = (bound) => (bound && typeof bound === "object" && "attribute" in bound ? { kind: "attr", value: bound.attribute }
  : bound && typeof bound === "object" && "const" in bound ? { kind: "const", value: String(bound.const) }
    : bound === null || bound === undefined || bound === "" ? { kind: "none", value: "" } : { kind: "invalid", value: JSON.stringify(bound) });
const BOUND_KINDS = [{ value: "none", label: "不设" }, { value: "const", label: "固定值 { const }" }, { value: "attr", label: "绑到属性 { attribute }" }];

export default function AttributeEditorPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [creating, setCreating] = useState(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["attributes"] });
  const { data: attributes = [] } = useQuery({ queryKey: ["attributes"], queryFn: () => base44.entities.Attribute.list(), initialData: [] });
  const { data: dataGraphs = [] } = useQuery({ queryKey: ["dataGraphs"], queryFn: () => base44.entities.DataGraph.list(), initialData: [] });
  const { data: gameplayTags = [] } = useQuery({ queryKey: ["gameplayTags"], queryFn: () => base44.entities.GameplayTag.list(), initialData: [] });

  const selectRecord = (record) => { setSelectedId(record.id); setDraft(normalizeAttributeRecord(record)); };
  const patch = (change) => setDraft((prev) => ({ ...prev, ...change }));

  const createMutation = useMutation({
    mutationFn: (record) => base44.entities.Attribute.create(record),
    onSuccess: (created) => { invalidate(); setCreating(null); selectRecord(created); },
  });
  const updateMutation = useMutation({
    mutationFn: () => base44.entities.Attribute.update(selectedId, attributeDraftToRecord(draft)),
    onSuccess: () => invalidate(),
  });
  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.Attribute.delete(id),
    onSuccess: () => { invalidate(); setSelectedId(null); setDraft(null); },
  });

  // 实时合同校验：把草稿并进全表，按引擎的装载规则整包编译。
  // 分清「这条属性自己的问题」和「别的属性的问题」：自己的拦保存；别人的如实提示但不拦——不然一条旧数据坏了，整页都改不了。
  const merged = useMemo(() => attributes.map((record) => (record.id === selectedId && draft ? attributeDraftToRecord(draft) : record)), [attributes, selectedId, draft]);
  const validation = useMemo(() => {
    const { definitions, graphs, issues } = buildSchemaInputsFromRecords(merged, dataGraphs);
    let schema = null;
    let all = issues;
    try {
      schema = compileDefinitions(definitions, graphs);
    } catch (error) {
      all = [...issues, ...(error.issues || [{ severity: "error", field_path: "attributes", message: error.message, fix: "" }])];
    }
    const ownIndex = attributes.findIndex((record) => record.id === selectedId);
    const isOwn = (item) => item.severity === "error" && (item.field_path.startsWith(`attributes.${draft?.attribute_id}.`) || item.field_path.startsWith(`attributes[${ownIndex}]`));
    const own = all.filter(isOwn);
    return {
      ok: own.length === 0,
      count: schema ? schema.count : 0,
      topoOrder: schema ? schema.topoOrder.map((i) => schema.names[i]) : [],
      issues: all,
      own,
      others: all.filter((item) => item.severity === "error" && !isOwn(item)),
    };
  }, [merged, dataGraphs, attributes, selectedId, draft?.attribute_id]);
  const graphCandidates = useGraphCandidates({ attributes: merged, dataGraphs, tags: gameplayTags });

  const otherAttributeIds = attributes.map((a) => a.attribute_id).filter((id) => id && id !== draft?.attribute_id);
  const minBound = draft ? boundView(draft.constraints.min) : { kind: "none", value: "" };
  const maxBound = draft ? boundView(draft.constraints.max) : { kind: "none", value: "" };
  const setBound = (side, kind, value) => patch({
    constraints: {
      ...draft.constraints,
      [side]: kind === "const" ? { const: value === "" ? 0 : Number(value) } : kind === "attr" ? { attribute: value } : null,
    },
  });
  const setRules = (rules) => patch({ events: { ...draft.events, rules } });
  const patchRule = (index, change) => setRules(draft.events.rules.map((rule, i) => (i === index ? { ...rule, ...change } : rule)));

  const handleCreate = () => {
    const id = creating.attribute_id.trim();
    if (!id || /\s/.test(id)) { alert("attribute_id 不能为空，也不能含空格"); return; }
    if (attributes.some((a) => a.attribute_id === id)) { alert(`已经有一个叫「${id}」的属性，换一个 id`); return; }
    createMutation.mutate(attributeDraftToRecord(newDraft(id, creating.name.trim() || id, creating.mode)));
  };
  const handleDelete = () => {
    if (!draft) return;
    const usedBy = [];
    attributes.filter((a) => a.id !== selectedId).forEach((a) => {
      const text = JSON.stringify([a.constraints, a.events]);
      if (text.includes(draft.attribute_id)) usedBy.push(a.attribute_id);
    });
    const warning = usedBy.length ? `\n\n它还被这些属性的约束或规则引用：${usedBy.join("、")}。删掉后那些属性会编译失败。` : "";
    if (window.confirm(`确定删除属性「${draft.attribute_id}」吗？${warning}`)) deleteMutation.mutate(selectedId);
  };

  const chipClass = `inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] ${!validation.ok ? "border-red-500/40 text-red-400" : validation.others.length ? "border-amber-500/40 text-amber-400" : "border-emerald-500/40 text-emerald-400"}`;
  return (
    <RecordWorkspace
      entityName="Attribute"
      records={attributes}
      columns={[
        { key: "attribute_id", label: "attribute_id", width: 220 },
        { key: "name", label: "名称", width: 180 },
        { key: "mode", label: "模式", width: 110 },
        { key: "calc_graph_id", label: "公式图", width: 280 },
        { key: "default_base_value", label: "出生初值", width: 100 },
      ]}
      toItem={(record) => ({ id: record.id, name: record.attribute_id, subtitle: `${record.name || ""}${record.mode ? ` · ${record.mode}` : " · 缺 mode"}` })}
      selectedId={selectedId}
      onSelect={selectRecord}
      onCreate={() => setCreating({ attribute_id: "", name: "", mode: "Computed" })}
      onDelete={(record) => { if (window.confirm(`确定删除属性「${record.attribute_id}」吗？`)) deleteMutation.mutate(record.id); }}
      headerRight={(
        <>
          <span className={chipClass} title={[...validation.own, ...validation.others].map((item) => `${item.field_path}：${item.message}`).join("\n")}>
            {!validation.ok || validation.others.length ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            {!validation.ok ? `${validation.own.length} 个问题` : validation.others.length ? `本属性有效 · 其它属性有 ${validation.others.length} 个问题` : `合同编译通过 · ${validation.count} 个属性`}
          </span>
          <Button size="sm" onClick={() => updateMutation.mutate()} disabled={!draft || !validation.ok || updateMutation.isPending}>
            <Save className="w-4 h-4 mr-1" /> 保存
          </Button>
          <Button size="sm" variant="destructive" onClick={handleDelete} disabled={!draft || deleteMutation.isPending}>
            <Trash2 className="w-4 h-4 mr-1" /> 删除
          </Button>
        </>
      )}
    >
      <Dialog open={creating !== null} onOpenChange={(open) => { if (!open) setCreating(null); }}>
        <DialogContent className="bg-[#15171C] border-[#2A2E37] text-[#e5e5e5]">
          <DialogHeader><DialogTitle className="text-[#e5e5e5]">新建属性</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm text-gray-400 mb-1.5 block">attribute_id（唯一标识，创建后不可改）</label>
              <Input value={creating?.attribute_id ?? ""} onChange={(e) => setCreating({ ...creating, attribute_id: e.target.value })} placeholder="例如 Attack、MaxHealth" className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5] font-mono" />
            </div>
            <div>
              <label className="text-sm text-gray-400 mb-1.5 block">显示名称</label>
              <Input value={creating?.name ?? ""} onChange={(e) => setCreating({ ...creating, name: e.target.value })} placeholder="例如 攻击力" className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5]" />
            </div>
            <div>
              <label className="text-sm text-gray-400 mb-1.5 block">模式</label>
              <SelectField label="" value={creating?.mode ?? "Computed"} options={[{ value: "Computed", label: "Computed（通道 + 公式图聚合）" }, { value: "Direct", label: "Direct（持久直写，可绑上下限）" }]} onChange={(mode) => setCreating({ ...creating, mode })} />
            </div>
            <Button onClick={handleCreate} className="w-full bg-[#D97706] hover:bg-[#B45309] text-black">创建</Button>
          </div>
        </DialogContent>
      </Dialog>

      {!draft ? (
        <div className="text-sm text-muted-foreground py-12 text-center">从左侧选择一个属性，或点击右上角「新建」。</div>
      ) : (
        <div className="max-w-3xl space-y-3">
          {!validation.ok && (
            <div className="bg-destructive/10 border border-destructive/30 rounded p-3 text-xs text-destructive space-y-1">
              {validation.own.map((item, index) => (
                <div key={index}><span className="font-mono font-semibold">{item.field_path}</span>：{item.message}{item.fix ? `（建议：${item.fix}）` : ""}</div>
              ))}
            </div>
          )}
          {validation.others.length > 0 && (
            <details className="border border-amber-500/40 rounded p-3 text-xs text-amber-400">
              <summary className="cursor-pointer">别的属性还有 {validation.others.length} 个问题（不拦本条的保存，但导出整包时会被拦）</summary>
              <div className="mt-2 space-y-1">
                {validation.others.map((item, index) => (
                  <div key={index}><span className="font-mono font-semibold">{item.field_path}</span>：{item.message}{item.fix ? `（建议：${item.fix}）` : ""}</div>
                ))}
              </div>
            </details>
          )}

          <Section title="基础定义">
            <div className="grid grid-cols-2 gap-3">
              <Field label="attribute_id（引用键，创建后不可改）" hint="修饰器、效果写入、约束绑定都按它引用；要改名就新建一条再迁引用">
                <Input value={draft.attribute_id} readOnly className="bg-[#0D0F14] border-[#2A2E37] text-gray-400 font-mono h-8 text-xs" />
              </Field>
              <TextField label="显示名称 name" value={draft.name} onChange={(name) => patch({ name })} />
              <SelectField label="模式 mode" value={draft.mode || ""} options={[{ value: "Computed", label: "Computed（通道 + 公式图聚合）" }, { value: "Direct", label: "Direct（持久直写，可绑上下限）" }]} onChange={(mode) => patch({ mode, ...(mode === "Computed" ? { channels: Object.keys(draft.channels).length ? draft.channels : { ...STANDARD_CHANNELS }, calc_graph_id: draft.calc_graph_id || STANDARD_STAT_GRAPH_ID } : {}) })} />
              <NumberField label="出生默认底数 default_base_value" value={draft.default_base_value} onChange={(value) => patch({ default_base_value: value })} hint="Computed 写入 Base；Direct 写入初始 Current" />
            </div>
            <TextField label="说明 description" value={draft.description} onChange={(description) => patch({ description })} placeholder="这个属性影响什么" />
          </Section>

          {draft.mode === "Computed" && (
            <Section title="通道与公式图（Computed）">
              <GraphPicker label="聚合公式图 calc_graph_id" candidates={graphCandidates.calc} value={draft.calc_graph_id} onChange={(calc_graph_id) => patch({ calc_graph_id })} allowNone={false} hint="只能选能当「属性公式」用的图：Core 标准图，或用途为「属性计算 / 钳制」且编译通过的数据图" />
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-gray-400">已声明通道 channels（公式图只能读这里声明的通道）</label>
                  <Button size="sm" variant="outline" onClick={() => patch({ channels: { ...STANDARD_CHANNELS } })}>套用标准三通道 flat / pct_add / mul</Button>
                </div>
                <div className="flex flex-wrap gap-2 mb-2">
                  {Object.keys(draft.channels).map((channel) => (
                    <span key={channel} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-muted text-xs font-mono">
                      {channel}
                      <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => { const next = { ...draft.channels }; delete next[channel]; patch({ channels: next }); }}>×</button>
                    </span>
                  ))}
                  {Object.keys(draft.channels).length === 0 && <span className="text-xs text-red-400">一个通道都没有，公式图读不到任何贡献</span>}
                </div>
                <ChannelAdder onAdd={(name) => patch({ channels: { ...draft.channels, [name]: {} } })} />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-gray-400">属性变体 variants（实体级公式替换：变体名 → 公式图）</label>
                  <Button size="sm" variant="outline" onClick={() => patch({ variants: { ...draft.variants, [`Variant${Object.keys(draft.variants).length + 1}`]: "" } })}><Plus className="w-3 h-3 mr-1" />添加变体</Button>
                </div>
                {Object.entries(draft.variants).map(([name, graphId]) => (
                  <div key={name} className="grid grid-cols-12 gap-2 items-end mb-2">
                    <div className="col-span-3"><TextField label="变体名" value={name} onChange={(next) => { const rest = Object.fromEntries(Object.entries(draft.variants).filter(([key]) => key !== name)); patch({ variants: { ...rest, [next]: graphId } }); }} /></div>
                    <div className="col-span-8"><GraphPicker label="变体公式图" candidates={graphCandidates.calc} value={graphId} onChange={(id) => patch({ variants: { ...draft.variants, [name]: id } })} allowNone={false} /></div>
                    <div className="col-span-1 pb-2"><Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => { const rest = { ...draft.variants }; delete rest[name]; patch({ variants: rest }); }}><Trash2 className="w-3.5 h-3.5" /></Button></div>
                  </div>
                ))}
                {Object.keys(draft.variants).length === 0 && <p className="text-[11px] text-gray-600">没有变体：所有实体都用 calc_graph_id</p>}
              </div>
            </Section>
          )}

          <Section title="约束（执行顺序：max → min → clamp_graph_id）">
            <div className="grid grid-cols-2 gap-3">
              {(["min", "max"]).map((side) => {
                const view = side === "min" ? minBound : maxBound;
                const label = side === "min" ? "下限 min" : "上限 max";
                return (
                  <div key={side} className="space-y-2">
                    <SelectField label={`${label} · 种类`} value={view.kind === "invalid" ? "none" : view.kind} options={BOUND_KINDS} onChange={(kind) => setBound(side, kind, kind === "attr" ? otherAttributeIds[0] || "" : "0")} />
                    {view.kind === "const" && <NumberField label={`${label} · 固定值`} value={Number(view.value)} onChange={(value) => setBound(side, "const", String(value ?? 0))} />}
                    {view.kind === "attr" && <SelectField label={`${label} · 绑定属性`} value={view.value} options={otherAttributeIds.map((id) => ({ value: id, label: id }))} onChange={(value) => setBound(side, "attr", value)} hint="不能绑到自己" />}
                    {view.kind === "invalid" && <p className="text-[11px] text-red-400">现在的写法 {view.value} 不是合同形状（{"{ const: 数值 }"} 或 {"{ attribute: 属性ID }"}），换个种类重设</p>}
                  </div>
                );
              })}
            </div>
            <GraphPicker label="钳制图 clamp_graph_id（可选）" candidates={graphCandidates.clamp} value={draft.constraints.clamp_graph_id} onChange={(clamp_graph_id) => patch({ constraints: { ...draft.constraints, clamp_graph_id } })} hint="过了上下限之后再执行；只能选能当「钳制」用的图（可读候选值、变化前的值）" />
          </Section>

          <Section title="事件（值变化时派发）">
            <GameplayTagSelect label="值变化事件标签 on_change" value={draft.events.on_change} tags={gameplayTags} onChange={(on_change) => patch({ events: { ...draft.events, on_change } })} />
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-gray-400">阈值 / 跃迁规则 rules（用校验图判定，成立时派发事件标签）</label>
                <Button size="sm" variant="outline" onClick={() => setRules([...draft.events.rules, { name: `Rule${draft.events.rules.length + 1}`, event_tag: "", validation_graph_id: "", params: {} }])}><Plus className="w-3 h-3 mr-1" />添加规则</Button>
              </div>
              {draft.events.rules.length === 0 && <p className="text-[11px] text-gray-600">没有规则</p>}
              {draft.events.rules.map((rule, index) => (
                <div key={index} className="border border-[#2A2E37] rounded p-2 space-y-2 mb-2">
                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-3"><TextField label="规则名 name" value={rule.name} onChange={(name) => patchRule(index, { name })} placeholder="例如 Death" /></div>
                    <div className="col-span-4"><GameplayTagSelect label="事件标签 event_tag" value={rule.event_tag} tags={gameplayTags} onChange={(event_tag) => patchRule(index, { event_tag })} /></div>
                    <div className="col-span-4"><GraphPicker label="校验图 validation_graph_id" candidates={graphCandidates.rule} value={rule.validation_graph_id} onChange={(validation_graph_id) => patchRule(index, { validation_graph_id })} allowNone={false} hint="只列能当「事件规则」用的校验图" /></div>
                    <div className="col-span-1 flex items-end pb-6"><Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => setRules(draft.events.rules.filter((_, i) => i !== index))}><Trash2 className="w-3.5 h-3.5" /></Button></div>
                  </div>
                  <RuleParamsEditor params={rule.params || {}} onChange={(params) => patchRule(index, { params })} />
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}
    </RecordWorkspace>
  );
}

/** 加通道：名字 + 按钮。 */
function ChannelAdder({ onAdd }) {
  const [name, setName] = useState("");
  return (
    <div className="flex gap-2">
      <Input placeholder="新增通道名（如 slow）" value={name} onChange={(e) => setName(e.target.value)} className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5] h-8 text-xs" />
      <Button type="button" variant="secondary" className="h-8" onClick={() => { const trimmed = name.trim(); if (!trimmed) return; onAdd(trimmed); setName(""); }}>添加通道</Button>
    </div>
  );
}

/** 规则参数 params：{ 参数名: 数值 }，导出时按名排序编成 float32 表，规则图里用 LoadConfigFloat 读取。 */
function RuleParamsEditor({ params, onChange }) {
  const [pending, setPending] = useState("");
  const entries = Object.entries(params || {});
  return (
    <div>
      <label className="text-[11px] text-gray-400">规则参数 params（规则图里用 LoadConfigFloat 按名读取）</label>
      {entries.length === 0 && <p className="text-[10px] text-gray-600">没有参数</p>}
      {entries.map(([key, value]) => (
        <div key={key} className="grid grid-cols-12 gap-2 items-end mb-1">
          <div className="col-span-4"><TextField label="参数名" value={key} onChange={(next) => onChange(Object.fromEntries(Object.entries(params).map(([k, v]) => (k === key ? [next.trim(), v] : [k, v]))))} /></div>
          <div className="col-span-6"><NumberField label="数值" value={typeof value === "number" ? value : undefined} onChange={(next) => onChange({ ...params, [key]: next ?? 0 })} /></div>
          <div className="col-span-2 flex items-end pb-2"><Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== key)))}><Trash2 className="w-3.5 h-3.5" /></Button></div>
        </div>
      ))}
      <div className="flex gap-2">
        <Input placeholder="参数名（如 threshold）" value={pending} onChange={(e) => setPending(e.target.value)} className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5] h-8 text-xs" />
        <Button type="button" variant="secondary" className="h-8" onClick={() => { const key = pending.trim(); if (!key) return; onChange({ ...(params || {}), [key]: 0 }); setPending(""); }}>添加参数</Button>
      </div>
    </div>
  );
}
