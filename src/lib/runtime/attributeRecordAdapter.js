/**
 * Base44 实体记录（Attribute / ModifierDefinition / DataGraph）到新 GAS 核心的统一适配器。
 * 兼容已迁移的新 schema 记录，以及尚未重新保存的旧记录。
 */
import { CORE_GRAPHS, STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from './coreGraphs.js';
import { toEngineGraph } from './graphAdapter.js';

export function normalizeAttributeRecord(rec) {
  const mode = rec?.mode === 'Direct' ? 'Direct' : 'Computed';
  const channels = mode === 'Computed'
    ? (rec?.channels && typeof rec.channels === 'object' && !Array.isArray(rec.channels)
      ? rec.channels
      : STANDARD_CHANNELS)
    : {};
  const calc_graph_id = mode === 'Computed'
    ? (rec?.calc_graph_id || STANDARD_STAT_GRAPH_ID)
    : '';
  const constraints = rec?.constraints && typeof rec.constraints === 'object'
    ? rec.constraints
    : {};
// 作者态允许数字或 { attr } 简写；统一归一成引擎合同形状 { const } / { attribute }。
const normalizeBound = (bound) => {
  if (bound === null || bound === undefined || bound === '') return null;
  if (typeof bound === 'object' && bound.attr !== undefined) return { attribute: bound.attr };
  if (typeof bound === 'object' && ('const' in bound || 'attribute' in bound)) return bound;
  const num = Number(bound);
  return Number.isFinite(num) ? { const: num } : null;
};
  const events = rec?.events && typeof rec.events === 'object'
    ? rec.events
    : { on_change: '', rules: [] };
  const variants = rec?.variants && typeof rec.variants === 'object'
    ? rec.variants
    : {};

  return {
    id: rec?.id,
    attribute_id: rec?.attribute_id || '',
    name: rec?.name || rec?.attribute_id || '',
    description: rec?.description || '',
    mode,
    default_base_value: Number.isFinite(Number(rec?.default_base_value)) ? Number(rec.default_base_value) : 100,
    channels,
    calc_graph_id,
    variants,
    constraints: {
      min: normalizeBound(constraints.min),
      max: normalizeBound(constraints.max),
      clamp_graph_id: constraints.clamp_graph_id || constraints.clampGraph || '',
    },
    events: {
      on_change: events.on_change || '',
      rules: Array.isArray(events.rules) ? events.rules : [],
    },
  };
}

export function normalizeModifierRecord(rec) {
  return {
    id: rec?.id,
    modifier_name: rec?.modifier_name || '',
    description: rec?.description || '',
    target_attribute_id: rec?.target_attribute_id || '',
    channel: rec?.channel || rec?.output_key || 'flat',
    eval_mode: rec?.eval_mode === 'Live' ? 'Live' : 'Snapshot',
    source_kind: rec?.source_kind || (rec?.curve_data_graph_id ? 'graph' : 'const'),
    const_value: Number.isFinite(Number(rec?.const_value)) ? Number(rec.const_value) : 0,
    config_key: rec?.config_key || '',
    magnitude_graph_id: rec?.magnitude_graph_id || rec?.curve_data_graph_id || '',
    stack_count: Number.isFinite(Number(rec?.stack_count)) ? Number(rec.stack_count) : 1,
    config_params: Array.isArray(rec?.config_params) ? rec.config_params.map((v) => Number(v) || 0).slice(0, 3) : [],
    is_active: rec?.is_active !== false,
  };
}

/** 把 Base44 的 Attribute[] + DataGraph[] 组装成 compileDefinitions 可直接编译的 { definitions, graphs }。 */
export function buildSchemaInputsFromRecords(attributeRecords, dataGraphRecords = []) {
  const graphs = { ...CORE_GRAPHS };
  for (const g of dataGraphRecords) {
    const id = g?.graph_id || g?.id;
    if (!id || graphs[id]) continue;
    const adapted = toEngineGraph(g, { kind: g?.kind || 'Formula' });
    if (adapted && adapted.graph) {
      graphs[id] = { ...adapted.graph, id };
    }
  }

  const definitions = {};
  for (const raw of attributeRecords) {
    const rec = normalizeAttributeRecord(raw);
    if (!rec.attribute_id) continue;
    const def = { mode: rec.mode };
    if (rec.name) def.name = rec.name;
    if (rec.description) def.description = rec.description;
    if (Number.isFinite(rec.default_base_value)) def.defaultBaseValue = rec.default_base_value;
    if (rec.mode === 'Computed') {
      def.channels = rec.channels;
      def.calcGraph = rec.calc_graph_id || STANDARD_STAT_GRAPH_ID;
      if (rec.variants && Object.keys(rec.variants).length > 0) {
        def.variants = rec.variants;
      }
    }
    const c = {};
    if (rec.constraints.min !== null && rec.constraints.min !== '' && rec.constraints.min !== undefined) {
      c.min = rec.constraints.min;
    }
    if (rec.constraints.max !== null && rec.constraints.max !== '' && rec.constraints.max !== undefined) {
      c.max = rec.constraints.max;
    }
    if (rec.constraints.clamp_graph_id) {
      c.clampGraph = rec.constraints.clamp_graph_id;
    }
    if (Object.keys(c).length > 0) def.constraints = c;

    const ev = {};
    if (rec.events.on_change) ev.onChange = rec.events.on_change;
    if (rec.events.rules.length > 0) {
      // 引擎合同：rules 是以规则名为键的字典，规则图字段叫 conditionGraph。
      ev.rules = {};
      for (const r of rec.events.rules) {
        if (!r?.name || !r?.event_tag || !r?.validation_graph_id) continue;
        ev.rules[r.name] = { conditionGraph: r.validation_graph_id, eventTag: r.event_tag, params: r.params || {} };
      }
      if (Object.keys(ev.rules).length === 0) delete ev.rules;
    }
    if (ev.onChange || ev.rules) def.events = ev;

    definitions[rec.attribute_id] = def;
  }

  return { definitions, graphs };
}
