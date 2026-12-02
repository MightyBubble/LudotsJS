import { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, Plus, Trash2, Layers, Save, CheckCircle2, AlertTriangle } from "lucide-react";
import RecordWorkspace from "@/components/ludots/RecordWorkspace";
import { Section } from "@/components/ludots/ui";
import { compileDefinitions } from "@/lib/gas/definitions";
import { CORE_GRAPHS, STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from "@/lib/runtime/coreGraphs";
import { normalizeAttributeRecord, buildSchemaInputsFromRecords } from "@/lib/runtime/attributeRecordAdapter";

// 约束上下限的引擎合同形状：恰好是 { const: number } 或 { attribute: string } 之一。
// formatBoundValue 把它拆成界面用的 { kind, value }，parseBoundValue 再装回去。
function formatBoundValue(bound) {
  if (bound === null || bound === undefined || bound === "") return { kind: "none", value: "" };
  if (typeof bound === "object") {
    if ("attribute" in bound) return { kind: "attr", value: bound.attribute };
    if ("attr" in bound) return { kind: "attr", value: bound.attr };
    if ("const" in bound) return { kind: "const", value: String(bound.const) };
    return { kind: "none", value: "" };
  }
  return { kind: "const", value: String(bound) };
}

function parseBoundValue(kind, raw) {
  if (kind === "none") return null;
  if (kind === "attr") return raw ? { attribute: raw } : null;
  const num = Number(raw);
  return Number.isFinite(num) ? { const: num } : null;
}

export default function AttributeEditorPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [newChannelName, setNewChannelName] = useState("");

  const queryClient = useQueryClient();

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
    if (!q) return attributes;
    return attributes.filter(
      (a) =>
        (a.attribute_id || "").toLowerCase().includes(q) ||
        (a.name || "").toLowerCase().includes(q)
    );
  }, [attributes, searchQuery]);

  const selectRecord = (rec) => {
    setSelectedId(rec.id);
    setDraft(normalizeAttributeRecord(rec));
  };

  const createMutation = useMutation({
    mutationFn: (payload) => base44.entities.Attribute.create(payload),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["attributes"] });
      selectRecord(created);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => base44.entities.Attribute.update(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["attributes"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.Attribute.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["attributes"] });
      setSelectedId(null);
      setDraft(null);
    },
  });

  const handleCreate = () => {
    const nextIdx = attributes.length + 1;
    createMutation.mutate({
      attribute_id: `Attr_${nextIdx}`,
      name: `新属性 ${nextIdx}`,
      description: "",
      mode: "Computed",
      default_base_value: 100,
      channels: STANDARD_CHANNELS,
      calc_graph_id: STANDARD_STAT_GRAPH_ID,
      variants: {},
      constraints: {},
      events: { on_change: "", rules: [] },
    });
  };

  const handleSave = () => {
    if (!draft || !selectedId) return;
    const { id: _ignore, ...payload } = draft;
    updateMutation.mutate({ id: selectedId, payload });
  };

  // 实时用新 GAS 编译器做契约校验
  const validation = useMemo(() => {
    const merged = attributes.map((a) => (a.id === selectedId && draft ? draft : a));
    const { definitions, graphs } = buildSchemaInputsFromRecords(merged, dataGraphs);
    try {
      const schema = compileDefinitions(definitions, graphs);
      return { ok: true, count: schema.count, topoOrder: schema.topoOrder.map((i) => schema.names[i]), issues: [] };
    } catch (err) {
      return {
        ok: false,
        issues: err.issues || [{ severity: "error", field_path: "attributes", message: err.message, fix: "" }],
      };
    }
  }, [attributes, selectedId, draft, dataGraphs]);

  const minBound = draft ? formatBoundValue(draft.constraints.min) : { kind: "none", value: "" };
  const maxBound = draft ? formatBoundValue(draft.constraints.max) : { kind: "none", value: "" };
  const otherAttrIds = attributes.map((a) => a.attribute_id).filter((id) => id && id !== draft?.attribute_id);

  return (
    <RecordWorkspace
      title="属性定义（GAS Attributes）"
      subtitle="对齐 GAS/attributes.json：Computed / Direct 模式、通道、公式图、约束与事件"
      icon={Layers}
      actions={
        <Button size="sm" onClick={handleCreate} disabled={createMutation.isPending}>
          <Plus className="w-4 h-4 mr-1" /> 新建属性
        </Button>
      }
      sidebar={
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索 attribute_id 或名称..."
              className="pl-8"
            />
          </div>
          <div className="space-y-1">
            {filtered.map((a) => {
              const norm = normalizeAttributeRecord(a);
              const active = a.id === selectedId;
              return (
                <button
                  key={a.id}
                  onClick={() => selectRecord(a)}
                  className={`w-full text-left px-3 py-2 rounded-md border text-sm transition ${
                    active ? "bg-primary/10 border-primary" : "border-transparent hover:bg-muted"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{norm.name || norm.attribute_id}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted font-mono">
                      {norm.mode}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground font-mono truncate">{norm.attribute_id}</div>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div
          className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
            validation.ok
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          }`}
        >
          {validation.ok ? (
            <>
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              <div>
                契约编译通过（共 {validation.count} 个属性）。拓扑顺序：{validation.topoOrder.join(" → ") || "无"}
              </div>
            </>
          ) : (
            <>
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="space-y-1">
                {validation.issues.map((iss, idx) => (
                  <div key={idx}>
                    <span className="font-mono font-semibold">{iss.field_path}</span>: {iss.message}
                    {iss.fix ? `（建议：${iss.fix}）` : ""}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {!draft ? (
          <div className="text-sm text-muted-foreground py-12 text-center">
            从左侧选择一个属性，或点击右上角「新建属性」。
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold font-mono">{draft.attribute_id || "未命名属性"}</h2>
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

            <Section title="基础定义">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-muted-foreground">attribute_id（唯一标识）</label>
                  <Input
                    value={draft.attribute_id}
                    onChange={(e) => setDraft({ ...draft, attribute_id: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">显示名称</label>
                  <Input
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">模式（mode）</label>
                  <Select
                    value={draft.mode}
                    onValueChange={(mode) =>
                      setDraft({
                        ...draft,
                        mode,
                        channels: mode === "Computed" ? (Object.keys(draft.channels || {}).length ? draft.channels : STANDARD_CHANNELS) : {},
                        calc_graph_id: mode === "Computed" ? (draft.calc_graph_id || STANDARD_STAT_GRAPH_ID) : "",
                      })
                    }
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Computed">Computed（通道 + 公式图聚合）</SelectItem>
                      <SelectItem value="Direct">Direct（持久直写，可绑上下限）</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">默认初值（default_base_value）</label>
                  <Input
                    type="number"
                    value={draft.default_base_value}
                    onChange={(e) => setDraft({ ...draft, default_base_value: Number(e.target.value) })}
                  />
                </div>
              </div>
            </Section>

            {draft.mode === "Computed" && (
              <Section title="通道与公式图（Computed）">
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-muted-foreground">聚合公式图（calc_graph_id）</label>
                    <Select
                      value={draft.calc_graph_id || STANDARD_STAT_GRAPH_ID}
                      onValueChange={(v) => setDraft({ ...draft, calc_graph_id: v })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {allGraphIds.map((gid) => (
                          <SelectItem key={gid} value={gid}>{gid}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-muted-foreground">已声明通道（channels）</label>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDraft({ ...draft, channels: { ...STANDARD_CHANNELS } })}
                      >
                        套用标准三通道（flat / pct_add / mul）
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-2 mb-2">
                      {Object.keys(draft.channels || {}).map((ch) => (
                        <span key={ch} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-muted text-xs font-mono">
                          {ch}
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => {
                              const next = { ...draft.channels };
                              delete next[ch];
                              setDraft({ ...draft, channels: next });
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <Input
                        placeholder="新增通道名（如 slow）"
                        value={newChannelName}
                        onChange={(e) => setNewChannelName(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          const name = newChannelName.trim();
                          if (!name) return;
                          setDraft({ ...draft, channels: { ...draft.channels, [name]: {} } });
                          setNewChannelName("");
                        }}
                      >
                        添加通道
                      </Button>
                    </div>
                  </div>
                </div>
              </Section>
            )}

            <Section title="约束（max → min → clampGraph）">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">下限（min）</label>
                  <div className="flex gap-2">
                    <Select
                      value={minBound.kind}
                      onValueChange={(k) =>
                        setDraft({
                          ...draft,
                          constraints: { ...draft.constraints, min: parseBoundValue(k, k === "const" ? "0" : otherAttrIds[0] || "") },
                        })
                      }
                    >
                      <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">无</SelectItem>
                        <SelectItem value="const">固定值</SelectItem>
                        <SelectItem value="attr">绑定属性</SelectItem>
                      </SelectContent>
                    </Select>
                    {minBound.kind === "const" && (
                      <Input
                        type="number"
                        value={minBound.value}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            constraints: { ...draft.constraints, min: parseBoundValue("const", e.target.value) },
                          })
                        }
                      />
                    )}
                    {minBound.kind === "attr" && (
                      <Select
                        value={minBound.value}
                        onValueChange={(v) =>
                          setDraft({ ...draft, constraints: { ...draft.constraints, min: { attribute: v } } })
                        }
                      >
                        <SelectTrigger><SelectValue placeholder="选择属性" /></SelectTrigger>
                        <SelectContent>
                          {otherAttrIds.map((aid) => (
                            <SelectItem key={aid} value={aid}>{aid}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">上限（max）</label>
                  <div className="flex gap-2">
                    <Select
                      value={maxBound.kind}
                      onValueChange={(k) =>
                        setDraft({
                          ...draft,
                          constraints: { ...draft.constraints, max: parseBoundValue(k, k === "const" ? "100" : otherAttrIds[0] || "") },
                        })
                      }
                    >
                      <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">无</SelectItem>
                        <SelectItem value="const">固定值</SelectItem>
                        <SelectItem value="attr">绑定属性</SelectItem>
                      </SelectContent>
                    </Select>
                    {maxBound.kind === "const" && (
                      <Input
                        type="number"
                        value={maxBound.value}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            constraints: { ...draft.constraints, max: parseBoundValue("const", e.target.value) },
                          })
                        }
                      />
                    )}
                    {maxBound.kind === "attr" && (
                      <Select
                        value={maxBound.value}
                        onValueChange={(v) =>
                          setDraft({ ...draft, constraints: { ...draft.constraints, max: { attribute: v } } })
                        }
                      >
                        <SelectTrigger><SelectValue placeholder="选择属性" /></SelectTrigger>
                        <SelectContent>
                          {otherAttrIds.map((aid) => (
                            <SelectItem key={aid} value={aid}>{aid}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-3">
                <label className="text-xs text-muted-foreground">可选钳制图（clamp_graph_id）</label>
                <Select
                  value={draft.constraints.clamp_graph_id || "__none__"}
                  onValueChange={(v) =>
                    setDraft({
                      ...draft,
                      constraints: { ...draft.constraints, clamp_graph_id: v === "__none__" ? "" : v },
                    })
                  }
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">不使用</SelectItem>
                    {allGraphIds.map((gid) => (
                      <SelectItem key={gid} value={gid}>{gid}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </Section>

            <Section title="事件派发（events）">
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-muted-foreground">值变化事件标签（on_change）</label>
                  <Input
                    placeholder="例如：Event.Attr.HealthChanged"
                    value={draft.events.on_change}
                    onChange={(e) =>
                      setDraft({ ...draft, events: { ...draft.events, on_change: e.target.value } })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-muted-foreground">阈值 / 跃迁规则（events.rules）</label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          events: {
                            ...draft.events,
                            rules: [
                              ...(draft.events.rules || []),
                              { name: `Rule${(draft.events.rules || []).length + 1}`, event_tag: "", validation_graph_id: allGraphIds[0] || "", params: {} },
                            ],
                          },
                        })
                      }
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> 添加规则
                    </Button>
                  </div>
                  {(draft.events.rules || []).map((rule, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center border rounded p-2">
                      <Input
                        className="col-span-3 h-8 text-xs"
                        placeholder="规则名"
                        value={rule.name || ""}
                        onChange={(e) => {
                          const rules = [...draft.events.rules];
                          rules[idx] = { ...rule, name: e.target.value };
                          setDraft({ ...draft, events: { ...draft.events, rules } });
                        }}
                      />
                      <Input
                        className="col-span-4 h-8 text-xs font-mono"
                        placeholder="事件标签（event_tag）"
                        value={rule.event_tag || ""}
                        onChange={(e) => {
                          const rules = [...draft.events.rules];
                          rules[idx] = { ...rule, event_tag: e.target.value };
                          setDraft({ ...draft, events: { ...draft.events, rules } });
                        }}
                      />
                      <Select
                        value={rule.validation_graph_id || "__none__"}
                        onValueChange={(v) => {
                          const rules = [...draft.events.rules];
                          rules[idx] = { ...rule, validation_graph_id: v === "__none__" ? "" : v };
                          setDraft({ ...draft, events: { ...draft.events, rules } });
                        }}
                      >
                        <SelectTrigger className="col-span-4 h-8 text-xs"><SelectValue placeholder="选择 Validation 图" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">未选择</SelectItem>
                          {allGraphIds.map((gid) => (
                            <SelectItem key={gid} value={gid}>{gid}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="col-span-1 h-8 w-8 text-destructive"
                        onClick={() => {
                          const rules = draft.events.rules.filter((_, i) => i !== idx);
                          setDraft({ ...draft, events: { ...draft.events, rules } });
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </Section>
          </div>
        )}
      </div>
    </RecordWorkspace>
  );
}
