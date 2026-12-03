/**
 * Base44 实体记录（Attribute / ModifierDefinition / DataGraph）到新 GAS 核心的统一适配器。
 * 作者态字段名是 snake_case（平台约定），引擎合同是 camelCase；这里只做改名和形状归一。
 * 缺的字段就让它缺着：不替作者补默认值，交给编译器报出来。静默补默认会把没迁移的旧记录伪装成合法数据。
 */
import { CORE_GRAPHS } from './coreGraphs.js';
import { toEngineGraph } from './graphAdapter.js';
import { issue } from '../gas/errors.js';

const problem = (severity, field_path, message, fix) => issue(severity, field_path, message, fix);
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// 约束上下限的引擎合同形状：恰好是 { const: number } 或 { attribute: string } 之一。
const normalizeBound = (bound) => {
  if (bound === null || bound === undefined || bound === '') return null;
  if (isPlainObject(bound)) {
    if (bound.attribute !== undefined) return { attribute: bound.attribute };
    if (bound.const !== undefined) return { const: bound.const };
    return bound;
  }
  const num = Number(bound);
  return Number.isFinite(num) ? { const: num } : bound;
};

/** 属性记录 → 作者态的标准形状。只归一形状和键名，不补值。 */
export function normalizeAttributeRecord(rec) {
  const constraints = isPlainObject(rec?.constraints) ? rec.constraints : {};
  const events = isPlainObject(rec?.events) ? rec.events : {};
  return {
    id: rec?.id,
    attribute_id: rec?.attribute_id ?? '',
    name: rec?.name ?? '',
    description: rec?.description ?? '',
    mode: rec?.mode ?? '',
    default_base_value: rec?.default_base_value,
    channels: isPlainObject(rec?.channels) ? rec.channels : {},
    calc_graph_id: rec?.calc_graph_id ?? '',
    variants: isPlainObject(rec?.variants) ? rec.variants : {},
    constraints: {
      min: normalizeBound(constraints.min),
      max: normalizeBound(constraints.max),
      clamp_graph_id: constraints.clamp_graph_id ?? '',
    },
    events: {
      on_change: events.on_change ?? '',
      rules: Array.isArray(events.rules) ? events.rules : [],
    },
  };
}

/**
 * 修饰器记录 → 作者态的标准形状。一条修饰器就是「往某属性的某通道持续投一个幅度」：
 *   { modifier_name, description, target_attribute_id, channel, eval_mode, source_kind, const_value, config_key, magnitude_graph_id, is_active }
 */
export function normalizeModifierRecord(rec) {
  return {
    id: rec?.id,
    modifier_name: rec?.modifier_name ?? '',
    description: rec?.description ?? '',
    target_attribute_id: rec?.target_attribute_id ?? '',
    channel: rec?.channel ?? '',
    eval_mode: rec?.eval_mode ?? '',
    source_kind: rec?.source_kind ?? '',
    const_value: rec?.const_value,
    config_key: rec?.config_key ?? '',
    magnitude_graph_id: rec?.magnitude_graph_id ?? '',
    is_active: rec?.is_active !== false,
  };
}

/** 把一条作者态修饰器转成引擎 modifiers[] 的一项；不合法时返回 issue。调用方已经保证引用的图和属性存在。 */
export function modifierToContract(modifier, index, prefix) {
  const path = `${prefix}[${index}]`;
  const sourceByKind = {
    const: typeof modifier.const_value === 'number' && Number.isFinite(modifier.const_value) ? { const: modifier.const_value } : null,
    configKey: modifier.config_key ? { configKey: modifier.config_key } : null,
    graph: modifier.magnitude_graph_id ? { graph: modifier.magnitude_graph_id } : null,
  };
  if (!['Snapshot', 'Live'].includes(modifier.eval_mode)) return { error: problem('error', `${path}.eval_mode`, '求值时机必须是 Snapshot 或 Live', 'Snapshot 施加时算一次，Live 每次重算都算') };
  if (!['const', 'configKey', 'graph'].includes(modifier.source_kind)) return { error: problem('error', `${path}.source_kind`, '幅度来源必须是 const、configKey、graph 之一', '选一种来源') };
  if (modifier.source_kind !== 'graph' && modifier.eval_mode === 'Live') return { error: problem('error', `${path}.eval_mode`, '常量和配置参数的幅度不会变，求值时机只能填 Snapshot', '改成 Snapshot；需要每次重算都变的幅度，把来源换成幅度图') };
  const source = sourceByKind[modifier.source_kind];
  if (!source) {
    const [field, hint] = modifier.source_kind === 'const' ? ['const_value', '填一个有限的数'] : modifier.source_kind === 'configKey' ? ['config_key', '填所属效果 configParams 里的参数名'] : ['magnitude_graph_id', '选一张幅度图'];
    return { error: problem('error', `${path}.${field}`, `来源是 ${modifier.source_kind}，但没有给出 ${field}`, hint) };
  }
  return { modifier: { attribute: modifier.target_attribute_id, channel: modifier.channel, eval: modifier.eval_mode, source } };
}

/**
 * 把 Base44 的 Attribute[] + DataGraph[] 组装成 compileDefinitions 可直接编译的 { definitions, graphs, issues }。
 * 通用数据图（usage = general）不属于 GAS 合同，不转。转不了的图、写了一半的规则都作为 error 报出来，不悄悄丢。
 */
export function buildSchemaInputsFromRecords(attributeRecords, dataGraphRecords = []) {
  const issues = [];
  const graphs = { ...CORE_GRAPHS };
  for (const record of dataGraphRecords) {
    if (record?.usage === 'general') continue;
    const id = record?.graph_id ?? record?.id;
    if (!id || graphs[id]) continue;
    const { graph, issues: graphIssues } = toEngineGraph(record);
    issues.push(...graphIssues);
    if (graph) graphs[id] = { ...graph, id };
  }

  const definitions = {};
  attributeRecords.forEach((raw, index) => {
    const rec = normalizeAttributeRecord(raw);
    if (!rec.attribute_id) {
      issues.push(problem('error', `attributes[${index}].attribute_id`, '属性记录缺少 attribute_id', '填上唯一的属性 id'));
      return;
    }
    if (definitions[rec.attribute_id]) {
      issues.push(problem('error', `attributes[${index}].attribute_id`, `属性 id 重复：${rec.attribute_id}`, '每个属性只能有一条定义'));
      return;
    }
    const path = `attributes.${rec.attribute_id}`;
    const def = { mode: rec.mode };
    if (rec.name) def.name = rec.name;
    if (rec.description) def.description = rec.description;
    if (Number.isFinite(rec.default_base_value)) def.defaultBaseValue = rec.default_base_value;
    if (rec.mode === 'Computed') {
      def.channels = rec.channels;
      def.calcGraph = rec.calc_graph_id;
      if (Object.keys(rec.variants).length > 0) def.variants = rec.variants;
    }
    const c = {};
    if (rec.constraints.min !== null) c.min = rec.constraints.min;
    if (rec.constraints.max !== null) c.max = rec.constraints.max;
    if (rec.constraints.clamp_graph_id) c.clampGraph = rec.constraints.clamp_graph_id;
    if (Object.keys(c).length > 0) def.constraints = c;

    const ev = {};
    if (rec.events.on_change) ev.onChange = rec.events.on_change;
    rec.events.rules.forEach((rule, ruleIndex) => {
      const at = `${path}.events.rules[${ruleIndex}]`;
      // 引擎合同：rules 是以规则名为键的字典，规则图字段叫 conditionGraph。写了一半的规则指出来，不悄悄丢。
      if (!rule?.name) { issues.push(problem('error', `${at}.name`, '规则缺少 name', '规则名是引擎里的键，必填')); return; }
      if (!rule.event_tag) { issues.push(problem('error', `${at}.event_tag`, `规则「${rule.name}」缺少 event_tag`, '填这条规则成立时派发的事件标签')); return; }
      if (!rule.validation_graph_id) { issues.push(problem('error', `${at}.validation_graph_id`, `规则「${rule.name}」缺少 validation_graph_id`, '选一张校验图')); return; }
      if (ev.rules && Object.prototype.hasOwnProperty.call(ev.rules, rule.name)) { issues.push(problem('error', `${at}.name`, `规则名重复：${rule.name}`, '每个规则名在一项属性里只能出现一次')); return; }
      ev.rules = ev.rules || {};
      ev.rules[rule.name] = { conditionGraph: rule.validation_graph_id, eventTag: rule.event_tag, ...(rule.params && Object.keys(rule.params).length ? { params: rule.params } : {}) };
    });
    if (ev.onChange || ev.rules) def.events = ev;
    definitions[rec.attribute_id] = def;
  });

  return { definitions, graphs, issues };
}

/**
 * 编辑器草稿 → 写回后端的记录。空的不写：没有的约束、事件、变体不占字段；
 * Direct 属性不带通道、公式图和变体（引擎合同禁止）。
 */
export function attributeDraftToRecord(draft) {
  const record = {
    attribute_id: draft.attribute_id,
    name: draft.name,
    description: draft.description ?? '',
    mode: draft.mode,
    default_base_value: Number.isFinite(draft.default_base_value) ? draft.default_base_value : 0,
  };
  if (draft.mode === 'Computed') {
    record.channels = draft.channels || {};
    record.calc_graph_id = draft.calc_graph_id || '';
    if (draft.variants && Object.keys(draft.variants).length) record.variants = draft.variants;
  }
  const constraints = {};
  if (draft.constraints?.min) constraints.min = draft.constraints.min;
  if (draft.constraints?.max) constraints.max = draft.constraints.max;
  if (draft.constraints?.clamp_graph_id) constraints.clamp_graph_id = draft.constraints.clamp_graph_id;
  if (Object.keys(constraints).length) record.constraints = constraints;
  const events = {};
  if (draft.events?.on_change) events.on_change = draft.events.on_change;
  if (draft.events?.rules?.length) events.rules = draft.events.rules.map((rule) => {
    const row = { name: rule.name ?? '', event_tag: rule.event_tag ?? '', validation_graph_id: rule.validation_graph_id ?? '' };
    if (rule.params && Object.keys(rule.params).length) row.params = rule.params;
    return row;
  });
  if (Object.keys(events).length) record.events = events;
  return record;
}
