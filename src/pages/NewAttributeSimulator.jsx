import React, { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Calculator, AlertTriangle, Activity, RotateCcw } from "lucide-react";
import { compileDefinitions } from "@/lib/gas/definitions";
import {
  createWorld,
  createGasEntity,
  initBase,
  writeCurrent,
  addContribution,
  setTagCount,
  readBase,
  readCurrent,
} from "@/lib/gas/aggregator";
import { createGasPipeline } from "@/lib/gas/gasSystems";
import {
  normalizeAttributeRecord,
  normalizeModifierRecord,
  buildSchemaInputsFromRecords,
} from "@/lib/runtime/attributeRecordAdapter";

export default function NewAttributeSimulatorPage() {
  const [baseOverrides, setBaseOverrides] = useState({});
  const [directOverrides, setDirectOverrides] = useState({});
  const [activeModifiers, setActiveModifiers] = useState({});
  const [tagOverrides, setTagOverrides] = useState({});

  const { data: attributes = [] } = useQuery({
    queryKey: ["attributes"],
    queryFn: () => base44.entities.Attribute.list(),
    initialData: [],
  });

  const { data: modifiers = [] } = useQuery({
    queryKey: ["modifierDefinitions"],
    queryFn: () => base44.entities.ModifierDefinition.list(),
    initialData: [],
  });

  const { data: dataGraphs = [] } = useQuery({
    queryKey: ["dataGraphs"],
    queryFn: () => base44.entities.DataGraph.list(),
    initialData: [],
  });

  const normAttributes = useMemo(() => attributes.map(normalizeAttributeRecord).filter((a) => a.attribute_id), [attributes]);
  const normModifiers = useMemo(() => modifiers.map(normalizeModifierRecord), [modifiers]);

  // 直接用 bitECS + src/lib/gas/ 新核心实时编译并运行一拍
  const simulation = useMemo(() => {
    if (normAttributes.length === 0) return { ok: true, empty: true, rows: [], events: [], elapsedMs: 0 };
    const { definitions, graphs } = buildSchemaInputsFromRecords(normAttributes, dataGraphs);
    const magnitudeGraphIds = normModifiers
      .filter((m) => m.source_kind === "graph" && m.magnitude_graph_id && graphs[m.magnitude_graph_id])
      .map((m) => m.magnitude_graph_id);

    try {
      const schema = compileDefinitions(definitions, graphs, { magnitudeGraphIds });
      const world = createWorld(schema, 4);
      const events = [];
      const pipeline = createGasPipeline(world, {
        emit: (e, attrId, oldVal, newVal, eventTag, ruleName) => {
          events.push({ attr: schema.names[attrId], oldVal, newVal, eventTag, ruleName });
        },
      });

      const entity = createGasEntity(world);
      const initValues = new Array(schema.count).fill(0);
      for (const a of normAttributes) {
        const idx = schema.ids.get(a.attribute_id);
        if (idx === undefined) continue;
        const val = baseOverrides[a.attribute_id] !== undefined ? Number(baseOverrides[a.attribute_id]) : a.default_base_value;
        initValues[idx] = Number.isFinite(val) ? val : 0;
      }
      initBase(world, entity, initValues);

      for (let t = 0; t < schema.tags.paths.length; t++) {
        const path = schema.tags.paths[t];
        const count = Number(tagOverrides[path] ?? 0);
        if (count > 0) setTagCount(world, entity, t, count);
      }

      for (const m of normModifiers) {
        const enabled = activeModifiers[m.id] ?? m.is_active;
        if (!enabled) continue;
        const attrId = schema.ids.get(m.target_attribute_id);
        if (attrId === undefined) continue;
        const chIndex = schema.channelNames[attrId]?.indexOf(m.channel) ?? -1;
        if (chIndex < 0) continue;

        if (m.source_kind === "const") {
          addContribution(world, entity, attrId, chIndex, m.const_value);
        } else if (m.source_kind === "graph" && schema.magnitudePrograms.has(m.magnitude_graph_id)) {
          addContribution(world, entity, attrId, chIndex, {
            program: schema.magnitudePrograms.get(m.magnitude_graph_id),
            stack: m.stack_count,
            config: m.config_params,
          });
        }
      }

      pipeline.step(0);

      for (const a of normAttributes) {
        if (a.mode !== "Direct") continue;
        if (directOverrides[a.attribute_id] === undefined) continue;
        const idx = schema.ids.get(a.attribute_id);
        const val = Number(directOverrides[a.attribute_id]);
        if (idx !== undefined && Number.isFinite(val)) {
          writeCurrent(world, entity, idx, val);
        }
      }
      pipeline.step(0);

      const rows = normAttributes.map((a) => {
        const idx = schema.ids.get(a.attribute_id);
        return {
          ...a,
          base: idx !== undefined ? readBase(world, entity, idx) : 0,
          current: idx !== undefined ? readCurrent(world, entity, idx) : 0,
        };
      });

      return {
        ok: true,
        empty: false,
        rows,
        events,
        tags: schema.tags.paths,
        elapsedMs: pipeline.aggregator.lastUpdateElapsedMs,
        processedEntities: pipeline.aggregator.lastProcessedEntities,
      };
    } catch (err) {
      return { ok: false, error: err.message, issues: err.issues || [] };
    }
  }, [normAttributes, normModifiers, dataGraphs, baseOverrides, directOverrides, activeModifiers, tagOverrides]);

  const handleReset = () => {
    setBaseOverrides({});
    setDirectOverrides({});
    setActiveModifiers({});
    setTagOverrides({});
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Calculator className="w-5 h-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">属性模拟器（bitECS + GAS 新核心）</h1>
            <p className="text-xs text-muted-foreground">
              直接运行与 C# 对齐的 float32 聚合器、约束与事件管线
            </p>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={handleReset}>
          <RotateCcw className="w-4 h-4 mr-1" /> 重置输入
        </Button>
      </div>

      {!simulation.ok && (
        <div className="p-4 rounded-md border border-destructive/40 bg-destructive/10 text-destructive text-sm space-y-1">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4" /> 契约编译或结算失败：{simulation.error}
          </div>
          {simulation.issues.map((iss, idx) => (
            <div key={idx} className="text-xs font-mono">
              {iss.field_path}: {iss.message} {iss.fix ? `(${iss.fix})` : ""}
            </div>
          ))}
        </div>
      )}

      {simulation.ok && simulation.empty && (
        <div className="text-sm text-muted-foreground py-12 text-center">
          还没有属性记录，请先在「属性定义」页面创建属性。
        </div>
      )}

      {simulation.ok && !simulation.empty && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="rounded-lg border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">属性实时结算结果</h2>
                <span className="text-xs font-mono text-muted-foreground flex items-center gap-1">
                  <Activity className="w-3.5 h-3.5" />
                  {simulation.elapsedMs.toFixed(3)} ms
                </span>
              </div>
              <div className="space-y-2">
                {simulation.rows.map((r) => (
                  <div key={r.attribute_id} className="grid grid-cols-12 items-center gap-2 text-sm border-b pb-2 last:border-0">
                    <div className="col-span-4">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-muted-foreground font-mono">
                        {r.attribute_id} · {r.mode}
                      </div>
                    </div>
                    <div className="col-span-4">
                      <label className="text-[11px] text-muted-foreground block">
                        {r.mode === "Computed" ? "Base 底数" : "Direct 直写"}
                      </label>
                      <Input
                        type="number"
                        className="h-8 text-xs font-mono"
                        value={
                          r.mode === "Computed"
                            ? (baseOverrides[r.attribute_id] ?? r.default_base_value)
                            : (directOverrides[r.attribute_id] ?? r.default_base_value)
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (r.mode === "Computed") {
                            setBaseOverrides({ ...baseOverrides, [r.attribute_id]: v });
                          } else {
                            setDirectOverrides({ ...directOverrides, [r.attribute_id]: v });
                          }
                        }}
                      />
                    </div>
                    <div className="col-span-4 text-right">
                      <div className="text-[11px] text-muted-foreground">Current</div>
                      <div className="text-base font-mono font-semibold">{r.current}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {simulation.events.length > 0 && (
              <div className="rounded-lg border p-4 space-y-2">
                <h2 className="text-sm font-semibold">本拍派发事件（{simulation.events.length}）</h2>
                <div className="space-y-1 text-xs font-mono">
                  {simulation.events.map((ev, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-muted/50 px-2 py-1 rounded">
                      <span>{ev.eventTag}{ev.ruleName ? ` (${ev.ruleName})` : ""}</span>
                      <span>{ev.attr}: {ev.oldVal} → {ev.newVal}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-lg border p-4 space-y-2">
              <h2 className="text-sm font-semibold">修饰器开关（{normModifiers.length}）</h2>
              {normModifiers.length === 0 ? (
                <div className="text-xs text-muted-foreground">暂无修饰器定义</div>
              ) : (
                <div className="space-y-1.5">
                  {normModifiers.map((m) => {
                    const enabled = activeModifiers[m.id] ?? m.is_active;
                    return (
                      <label key={m.id} className="flex items-center justify-between gap-2 text-xs p-2 rounded border cursor-pointer">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => setActiveModifiers({ ...activeModifiers, [m.id]: e.target.checked })}
                          />
                          <div className="truncate">
                            <div className="font-medium truncate">{m.modifier_name}</div>
                            <div className="text-muted-foreground font-mono truncate">
                              {m.target_attribute_id}.{m.channel} = {m.source_kind === "const" ? m.const_value : m.source_kind}
                            </div>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {simulation.tags.length > 0 && (
              <div className="rounded-lg border p-4 space-y-2">
                <h2 className="text-sm font-semibold">公式依赖的标签计数</h2>
                <div className="space-y-2">
                  {simulation.tags.map((tagPath) => (
                    <div key={tagPath} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono truncate">{tagPath}</span>
                      <Input
                        type="number"
                        min={0}
                        className="w-20 h-7 text-xs font-mono"
                        value={tagOverrides[tagPath] ?? 0}
                        onChange={(e) => setTagOverrides({ ...tagOverrides, [tagPath]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
