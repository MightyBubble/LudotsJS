import React, { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, Plus, Trash2, GitBranch, Save } from "lucide-react";
import RecordWorkspace from "@/components/ludots/RecordWorkspace";
import { Section } from "@/components/ludots/ui";
import { CORE_GRAPHS } from "@/lib/runtime/coreGraphs";
import { normalizeAttributeRecord, normalizeModifierRecord } from "@/lib/runtime/attributeRecordAdapter";

export default function ModifierDefinitionEditorPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);

  const queryClient = useQueryClient();

  const { data: modifiers = [] } = useQuery({
    queryKey: ["modifierDefinitions"],
    queryFn: () => base44.entities.ModifierDefinition.list(),
    initialData: [],
  });

  const { data: attributes = [] } = useQuery({
    queryKey: ["attributes"],
    queryFn: () => base44.entities.Attribute.list(),
    initialData: [],
  });

  const { data: dataGraphs = [] } = useQuery({
    queryKey: ["dataGraphs"],
    queryFn: () => base44.entities.DataGraph.list(),
    initialData: [],
  });

  const computedAttributes = useMemo(
    () => attributes.map(normalizeAttributeRecord).filter((a) => a.mode === "Computed" && a.attribute_id),
    [attributes]
  );

  const targetAttr = useMemo(
    () => computedAttributes.find((a) => a.attribute_id === draft?.target_attribute_id) || null,
    [computedAttributes, draft?.target_attribute_id]
  );

  const targetChannels = useMemo(
    () => (targetAttr ? Object.keys(targetAttr.channels || {}) : ["flat", "pct_add", "mul"]),
    [targetAttr]
  );

  const allGraphIds = useMemo(() => {
    const ids = new Set(Object.keys(CORE_GRAPHS));
    for (const g of dataGraphs) {
      if (g.graph_id) ids.add(g.graph_id);
      else if (g.id) ids.add(g.id);
    }
    return [...ids];
  }, [dataGraphs]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return modifiers;
    return modifiers.filter(
      (m) =>
        (m.modifier_name || "").toLowerCase().includes(q) ||
        (m.target_attribute_id || "").toLowerCase().includes(q)
    );
  }, [modifiers, searchQuery]);

  const selectRecord = (rec) => {
    setSelectedId(rec.id);
    setDraft(normalizeModifierRecord(rec));
  };

  const createMutation = useMutation({
    mutationFn: (payload) => base44.entities.ModifierDefinition.create(payload),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["modifierDefinitions"] });
      selectRecord(created);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => base44.entities.ModifierDefinition.update(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["modifierDefinitions"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.ModifierDefinition.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["modifierDefinitions"] });
      setSelectedId(null);
      setDraft(null);
    },
  });

  const handleCreate = () => {
    const firstAttr = computedAttributes[0];
    const firstChannel = firstAttr ? Object.keys(firstAttr.channels || {})[0] || "flat" : "flat";
    createMutation.mutate({
      modifier_name: `新修饰器 ${modifiers.length + 1}`,
      description: "",
      target_attribute_id: firstAttr?.attribute_id || "",
      channel: firstChannel,
      eval_mode: "Snapshot",
      source_kind: "const",
      const_value: 10,
      config_key: "",
      magnitude_graph_id: "",
      stack_count: 1,
      config_params: [],
      is_active: true,
    });
  };

  const handleSave = () => {
    if (!draft || !selectedId) return;
    const { id: _ignore, ...payload } = draft;
    updateMutation.mutate({ id: selectedId, payload });
  };

  return (
    <RecordWorkspace
      title="修饰器定义（GAS Modifiers）"
      subtitle="对齐 GAS/effects.json modifiers[]：目标 Computed 属性、通道、Snapshot/Live 与幅度来源"
      icon={GitBranch}
      actions={
        <Button size="sm" onClick={handleCreate} disabled={createMutation.isPending}>
          <Plus className="w-4 h-4 mr-1" /> 新建修饰器
        </Button>
      }
      sidebar={
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索修饰器或目标属性..."
              className="pl-8"
            />
          </div>
          <div className="space-y-1">
            {filtered.map((m) => {
              const norm = normalizeModifierRecord(m);
              const active = m.id === selectedId;
              return (
                <button
                  key={m.id}
                  onClick={() => selectRecord(m)}
                  className={`w-full text-left px-3 py-2 rounded-md border text-sm transition ${
                    active ? "bg-primary/10 border-primary" : "border-transparent hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{norm.modifier_name}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted font-mono">{norm.eval_mode}</span>
                  </div>
                  <div className="text-xs text-muted-foreground font-mono truncate">
                    {norm.target_attribute_id || "未指定"}.{norm.channel}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      {!draft ? (
        <div className="text-sm text-muted-foreground py-12 text-center">
          从左侧选择一个修饰器，或点击右上角「新建修饰器」。
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{draft.modifier_name}</h2>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={handleSave} disabled={updateMutation.isPending}>
                <Save className="w-4 h-4 mr-1" /> 保存
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => deleteMutation.mutate(selectedId)}
                disabled={deleteMutation.isPending}
              >
                <Trash2 className="w-4 h-4 mr-1" /> 删除
              </Button>
            </div>
          </div>

          <Section title="目标与通道">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground">修饰器名称</label>
                <Input
                  value={draft.modifier_name}
                  onChange={(e) => setDraft({ ...draft, modifier_name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">求值时机（eval_mode）</label>
                <Select
                  value={draft.eval_mode}
                  onValueChange={(eval_mode) => setDraft({ ...draft, eval_mode })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Snapshot">Snapshot（施加时快照）</SelectItem>
                    <SelectItem value="Live">Live（每次重算动态求值）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">目标 Computed 属性</label>
                <Select
                  value={draft.target_attribute_id}
                  onValueChange={(target_attribute_id) => {
                    const attr = computedAttributes.find((a) => a.attribute_id === target_attribute_id);
                    const ch = attr ? Object.keys(attr.channels || {})[0] || "flat" : draft.channel;
                    setDraft({ ...draft, target_attribute_id, channel: ch });
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="选择 Computed 属性" /></SelectTrigger>
                  <SelectContent>
                    {computedAttributes.map((a) => (
                      <SelectItem key={a.attribute_id} value={a.attribute_id}>
                        {a.name} ({a.attribute_id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">目标通道（channel）</label>
                <Select
                  value={draft.channel}
                  onValueChange={(channel) => setDraft({ ...draft, channel })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {targetChannels.map((ch) => (
                      <SelectItem key={ch} value={ch}>{ch}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </Section>

          <Section title="幅度来源（magnitude）">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground">来源类型（source_kind）</label>
                <Select
                  value={draft.source_kind}
                  onValueChange={(source_kind) => setDraft({ ...draft, source_kind })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="const">常量（const）</SelectItem>
                    <SelectItem value="configKey">配置键（configKey）</SelectItem>
                    <SelectItem value="graph">幅度图（graph）</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {draft.source_kind === "const" && (
                <div>
                  <label className="text-xs text-muted-foreground">常量值（const_value）</label>
                  <Input
                    type="number"
                    value={draft.const_value}
                    onChange={(e) => setDraft({ ...draft, const_value: Number(e.target.value) })}
                  />
                </div>
              )}

              {draft.source_kind === "configKey" && (
                <div>
                  <label className="text-xs text-muted-foreground">配置键名（config_key）</label>
                  <Input
                    value={draft.config_key}
                    onChange={(e) => setDraft({ ...draft, config_key: e.target.value })}
                  />
                </div>
              )}

              {draft.source_kind === "graph" && (
                <div>
                  <label className="text-xs text-muted-foreground">幅度图 ID（magnitude_graph_id）</label>
                  <Select
                    value={draft.magnitude_graph_id || "__none__"}
                    onValueChange={(v) => setDraft({ ...draft, magnitude_graph_id: v === "__none__" ? "" : v })}
                  >
                    <SelectTrigger><SelectValue placeholder="选择幅度图" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">未选择</SelectItem>
                      {allGraphIds.map((gid) => (
                        <SelectItem key={gid} value={gid}>{gid}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </Section>
        </div>
      )}
    </RecordWorkspace>
  );
}
