import { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Save, Trash2, CheckCircle2, AlertTriangle, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import RecordWorkspace from "@/components/ludots/RecordWorkspace";
import { Section, Field, SelectField, NumberField, TextField, BoolField } from "@/components/ludots/ui";
import GraphPicker from "@/components/ludots/GraphPicker";
import useGraphCandidates from "@/components/ludots/useGraphCandidates";
import { normalizeAttributeRecord, normalizeModifierRecord, modifierToContract } from "@/lib/runtime/attributeRecordAdapter";
import { validateContractModifier } from "@/lib/runtime/gasRuntimeExport";

const SOURCE_KINDS = [
  { value: "const", label: "常量 const" },
  { value: "configKey", label: "效果配置参数 configKey" },
  { value: "graph", label: "幅度图 graph" },
];

/** 草稿里只留合同要的字段；没选的来源不留残值。 */
const draftToRecord = (draft) => ({
  modifier_name: draft.modifier_name,
  description: draft.description ?? "",
  target_attribute_id: draft.target_attribute_id,
  channel: draft.channel,
  eval_mode: draft.eval_mode,
  source_kind: draft.source_kind,
  ...(draft.source_kind === "const" ? { const_value: Number.isFinite(draft.const_value) ? draft.const_value : 0 } : {}),
  ...(draft.source_kind === "configKey" ? { config_key: draft.config_key } : {}),
  ...(draft.source_kind === "graph" ? { magnitude_graph_id: draft.magnitude_graph_id } : {}),
  is_active: draft.is_active !== false,
});

/**
 * 修饰器定义：往某 Computed 属性的某通道持续投一个幅度。效果用 modifier_refs 按名字引用，导出时内联进 effects.json 的 modifiers[]。
 * 这里的校验和导出器共用同一份规则；名字全局唯一，创建后不可改。
 */
export default function ModifierDefinitionEditorPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [creating, setCreating] = useState(null);

  const invalidate = () => { ["modifierDefinitions"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] })); };
  const { data: modifiers = [] } = useQuery({ queryKey: ["modifierDefinitions"], queryFn: () => base44.entities.ModifierDefinition.list(), initialData: [] });
  const { data: attributes = [] } = useQuery({ queryKey: ["attributes"], queryFn: () => base44.entities.Attribute.list(), initialData: [] });
  const { data: dataGraphs = [] } = useQuery({ queryKey: ["dataGraphs"], queryFn: () => base44.entities.DataGraph.list(), initialData: [] });
  const { data: gameplayTags = [] } = useQuery({ queryKey: ["gameplayTags"], queryFn: () => base44.entities.GameplayTag.list(), initialData: [] });
  const { data: effects = [] } = useQuery({ queryKey: ["effects"], queryFn: () => base44.entities.Effect.list(), initialData: [] });

  const computedAttributes = useMemo(
    () => attributes.map(normalizeAttributeRecord).filter((a) => a.mode === "Computed" && a.attribute_id),
    [attributes],
  );
  const definitions = useMemo(() => Object.fromEntries(attributes.map((a) => [a.attribute_id, { mode: a.mode, channels: a.channels || {} }])), [attributes]);
  const graphCandidates = useGraphCandidates({ attributes, dataGraphs, tags: gameplayTags });

  const selectRecord = (record) => { setSelectedId(record.id); setDraft(normalizeModifierRecord(record)); };
  const patch = (change) => setDraft((prev) => ({ ...prev, ...change }));

  const createMutation = useMutation({
    mutationFn: (record) => base44.entities.ModifierDefinition.create(record),
    onSuccess: (created) => { invalidate(); setCreating(null); selectRecord(created); },
  });
  const updateMutation = useMutation({
    mutationFn: () => base44.entities.ModifierDefinition.update(selectedId, draftToRecord(draft)),
    onSuccess: () => invalidate(),
  });
  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.ModifierDefinition.delete(id),
    onSuccess: () => { invalidate(); setSelectedId(null); setDraft(null); },
  });

  // 实时校验：名字唯一 + 这条定义能作为合同里的一个 modifiers[] 项通过校验 + 幅度图可用。
  const validation = useMemo(() => {
    if (!draft) return { ok: false, issues: [] };
    const issues = [];
    if (!draft.modifier_name.trim()) issues.push({ severity: "error", field_path: "modifier_name", message: "修饰器名不能为空", fix: "填一个全局唯一的名字" });
    else if (modifiers.some((m) => m.id !== selectedId && m.modifier_name === draft.modifier_name)) issues.push({ severity: "error", field_path: "modifier_name", message: `修饰器名字重复：${draft.modifier_name}`, fix: "名字是 Effect.modifier_refs 引用的键，全局唯一" });
    const converted = modifierToContract(draft, 0, "modifier");
    if (converted.error) issues.push(converted.error);
    else {
      validateContractModifier(converted.modifier, "modifier", { definitions, durable: true }, issues);
      if (draft.source_kind === "graph" && draft.magnitude_graph_id && !(graphCandidates.magnitude || []).some((entry) => entry.id === draft.magnitude_graph_id && entry.ok)) {
        issues.push({ severity: "error", field_path: "magnitude_graph_id", message: `幅度图「${draft.magnitude_graph_id}」不存在，或此刻编不过`, fix: "选一张用途为「曲线 / 幅度」且校验通过的数据图" });
      }
    }
    return { ok: issues.every((item) => item.severity !== "error"), issues, contract: converted.modifier };
  }, [draft, modifiers, selectedId, definitions, graphCandidates]);

  const target = computedAttributes.find((a) => a.attribute_id === draft?.target_attribute_id);
  const targetChannels = target ? Object.keys(target.channels) : [];
  const referencingEffects = useMemo(() => (draft ? effects.filter((effect) => (effect.modifier_refs || []).includes(draft.modifier_name)) : []), [effects, draft?.modifier_name]);

  const handleCreate = () => {
    const name = creating.modifier_name.trim();
    if (!name) { alert("修饰器名不能为空"); return; }
    if (modifiers.some((m) => m.modifier_name === name)) { alert(`已经有一个叫「${name}」的修饰器，换一个名字`); return; }
    const first = computedAttributes[0];
    createMutation.mutate(draftToRecord({ ...creating, modifier_name: name, description: "", target_attribute_id: first?.attribute_id ?? "", channel: first ? Object.keys(first.channels)[0] ?? "" : "", eval_mode: "Snapshot", source_kind: "const", const_value: 10, is_active: true }));
  };
  const handleDelete = () => {
    if (!draft) return;
    const warning = referencingEffects.length ? `\n\n它还被这些效果引用：${referencingEffects.map((effect) => effect.effect_id).join("、")}。删掉后那些效果会编译失败。` : "";
    if (window.confirm(`确定删除修饰器「${draft.modifier_name}」吗？${warning}`)) deleteMutation.mutate(selectedId);
  };

  const chipClass = `inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] ${validation.ok ? "border-emerald-500/40 text-emerald-400" : "border-red-500/40 text-red-400"}`;
  return (
    <RecordWorkspace
      entityName="ModifierDefinition"
      records={modifiers}
      columns={[
        { key: "modifier_name", label: "modifier_name", width: 240 },
        { key: "target_attribute_id", label: "目标属性", width: 180 },
        { key: "channel", label: "通道", width: 120 },
        { key: "eval_mode", label: "求值时机", width: 110 },
        { key: "source_kind", label: "来源", width: 120 },
        { key: "is_active", label: "启用", width: 80 },
      ]}
      toItem={(record) => ({ id: record.id, name: record.modifier_name || "（未命名）", subtitle: `${record.target_attribute_id || "?"}.${record.channel || "?"} · ${record.eval_mode || "?"}${record.is_active === false ? " · 已停用" : ""}` })}
      selectedId={selectedId}
      onSelect={selectRecord}
      onCreate={() => setCreating({ modifier_name: "" })}
      onDelete={(record) => { if (window.confirm(`确定删除修饰器「${record.modifier_name}」吗？`)) deleteMutation.mutate(record.id); }}
      headerRight={(
        <>
          {draft && <span className={chipClass} title={validation.issues.map((item) => `${item.field_path}：${item.message}`).join("\n")}>
            {validation.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
            {validation.ok ? "定义有效" : `${validation.issues.filter((item) => item.severity === "error").length} 个问题`}
          </span>}
          <Button size="sm" onClick={() => updateMutation.mutate()} disabled={!draft || !validation.ok || updateMutation.isPending}><Save className="w-4 h-4 mr-1" /> 保存</Button>
          <Button size="sm" variant="destructive" onClick={handleDelete} disabled={!draft || deleteMutation.isPending}><Trash2 className="w-4 h-4 mr-1" /> 删除</Button>
        </>
      )}
    >
      <Dialog open={creating !== null} onOpenChange={(open) => { if (!open) setCreating(null); }}>
        <DialogContent className="bg-[#15171C] border-[#2A2E37] text-[#e5e5e5]">
          <DialogHeader><DialogTitle className="text-[#e5e5e5]">新建修饰器定义</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div>
              <label className="text-sm text-gray-400 mb-1.5 block">修饰器名（全局唯一，创建后不可改）</label>
              <Input value={creating?.modifier_name ?? ""} onChange={(e) => setCreating({ ...creating, modifier_name: e.target.value })} placeholder="例如 英雄等级-护甲成长" className="bg-[#0D0F14] border-[#2A2E37] text-[#e5e5e5]" />
              <p className="text-[11px] text-gray-600 mt-1">效果用 modifier_refs 按这个名字引用。</p>
            </div>
            <Button onClick={handleCreate} className="w-full bg-[#D97706] hover:bg-[#B45309] text-black">创建</Button>
          </div>
        </DialogContent>
      </Dialog>

      {!draft ? (
        <div className="text-sm text-muted-foreground py-12 text-center">从左侧选择一个修饰器，或点击右上角「新建」。</div>
      ) : (
        <div className="max-w-3xl space-y-3">
          {!validation.ok && (
            <div className="bg-destructive/10 border border-destructive/30 rounded p-3 text-xs text-destructive space-y-1">
              {validation.issues.filter((item) => item.severity === "error").map((item, index) => (
                <div key={index}><span className="font-mono font-semibold">{item.field_path}</span>：{item.message}{item.fix ? `（建议：${item.fix}）` : ""}</div>
              ))}
            </div>
          )}
          {referencingEffects.length > 0 && (
            <div className="border border-[#2A2E37] rounded p-3 text-xs text-gray-400">
              被 {referencingEffects.length} 个效果引用：<span className="font-mono text-[#dce2e8]">{referencingEffects.map((effect) => effect.effect_id).join("、")}</span>
            </div>
          )}

          <Section title="目标与求值">
            <div className="grid grid-cols-2 gap-3">
              <Field label="修饰器名 modifier_name（引用键，创建后不可改）">
                <Input value={draft.modifier_name} readOnly className="bg-[#0D0F14] border-[#2A2E37] text-gray-400 h-8 text-xs" />
              </Field>
              <TextField label="说明 description" value={draft.description} onChange={(description) => patch({ description })} />
              <SelectField
                label="目标属性 target_attribute_id（只能是 Computed）"
                value={draft.target_attribute_id}
                options={computedAttributes.map((a) => ({ value: a.attribute_id, label: `${a.name && a.name !== a.attribute_id ? `${a.name} ` : ""}${a.attribute_id}` }))}
                onChange={(target_attribute_id) => {
                  const next = computedAttributes.find((a) => a.attribute_id === target_attribute_id);
                  patch({ target_attribute_id, channel: next ? Object.keys(next.channels)[0] ?? "" : "" });
                }}
                hint={computedAttributes.length ? undefined : "还没有任何 Computed 属性，先在属性定义里建"}
              />
              <SelectField
                label="目标通道 channel"
                value={draft.channel}
                options={targetChannels.some((channel) => channel === draft.channel) ? targetChannels.map((channel) => ({ value: channel, label: channel })) : [...(draft.channel ? [{ value: draft.channel, label: `${draft.channel} · 未声明` }] : []), ...targetChannels.map((channel) => ({ value: channel, label: channel }))]}
                onChange={(channel) => patch({ channel })}
                hint={target && targetChannels.length === 0 ? "这个属性没有声明任何通道" : "通道由目标属性的 channels 声明"}
              />
              <SelectField
                label="求值时机 eval_mode"
                value={draft.eval_mode}
                options={[{ value: "Snapshot", label: "Snapshot（施加时算一次，之后固定）" }, { value: "Live", label: "Live（每次重算都重新求值）" }]}
                onChange={(eval_mode) => patch({ eval_mode })}
                hint="Live 只对图幅度有意义：常量和配置参数本来就不变"
              />
              <div className="flex items-end pb-2"><BoolField label="启用 is_active（停用的定义不能被效果引用）" value={draft.is_active} onChange={(is_active) => patch({ is_active })} /></div>
            </div>
          </Section>

          <Section title="幅度来源">
            <div className="grid grid-cols-2 gap-3">
              <SelectField label="来源类型 source_kind" value={draft.source_kind} options={SOURCE_KINDS} onChange={(source_kind) => patch({ source_kind })} />
              {draft.source_kind === "const" && <NumberField label="常量幅度 const_value" value={draft.const_value} onChange={(const_value) => patch({ const_value })} />}
              {draft.source_kind === "configKey" && <TextField label="配置参数名 config_key" value={draft.config_key} onChange={(config_key) => patch({ config_key })} placeholder="例如 ratio" hint="引用它的效果必须在 configParams 里声明这个键" />}
              {draft.source_kind === "graph" && (
                <GraphPicker
                  label="幅度图 magnitude_graph_id"
                  candidates={graphCandidates.magnitude}
                  value={draft.magnitude_graph_id}
                  onChange={(magnitude_graph_id) => patch({ magnitude_graph_id })}
                  allowNone={false}
                  hint="只列用途为「曲线 / 幅度」且校验通过的数据图"
                />
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-gray-600">
              幅度图在数据图编辑器里画：
              <Link to="/UnifiedGraphEditor?type=data" className="inline-flex items-center gap-1 text-[#E2D8B3]"><ExternalLink className="w-3 h-3" />打开数据图编辑器</Link>
            </div>
          </Section>

          <Section title="导出后的样子（effects.json modifiers[] 的一项）">
            <code className="block font-mono text-[10px] text-gray-500 break-all">{JSON.stringify(validation.contract ?? draftToRecord(draft))}</code>
          </Section>
        </div>
      )}
    </RecordWorkspace>
  );
}
