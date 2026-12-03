import { validateCSharpGraph } from './csharpGraphContract.js';

const EFFECT_FIELDS = [
  'tags','presetType','lifetime','participatesInResponse','expireCondition','duration','modifiers','targetQuery','targetFilter','targetDispatch','projectile',
  'unitCreation','displacement','relation','revealArea','submitOrderFromBlackboard','progression','phaseGraphs','phaseListeners','configParams','grantedTags','stack'
];
const CONFIG_TYPES = new Set(['Float','Int','EffectTemplate','Attribute','ExchangeOperation','EntityTemplate','LifecycleAttributeValueSource']);
const DEPLOY_GRAPH = {
  id: 'Graph.Lifecycle.DeployConsumeSource', kind: 'Effect', entry: 'begin', outputs: [],
  nodes: [
    { id: 'begin', op: 'BeginLifecycleTransaction', next: 'materialize' },
    { id: 'materialize', op: 'InvokeBuiltin', builtinHandler: 'MaterializeTemplate', next: 'copyIdentity' },
    { id: 'copyIdentity', op: 'InvokeBuiltin', builtinHandler: 'CopyIdentityComponents', next: 'copyAttrs' },
    { id: 'copyAttrs', op: 'InvokeBuiltin', builtinHandler: 'CopyAttributeSlice', next: 'clearFx' },
    { id: 'clearFx', op: 'InvokeBuiltin', builtinHandler: 'ClearActiveEffects', next: 'transferId' },
    { id: 'transferId', op: 'InvokeBuiltin', builtinHandler: 'TransferStableId', next: 'consume' },
    { id: 'consume', op: 'InvokeBuiltin', builtinHandler: 'ConsumeEntity' }
  ]
};

const clean = (value) => {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, clean(v)]));
  return value;
};

const LEGACY_OP_FOR_WRITE = { AddCurrent: 'Add', AddBase: 'Add', SetCurrent: 'Override', SetBase: 'Override' };

/** 幅度固化成常量。const 直接用；configKey 按效果声明的参数值固化（并提示）；图幅度今天的引擎没有对应物，报错。 */
function legacyValue(effect, source, at, errors, warnings) {
  if (typeof source?.const === 'number') return source.const;
  if (typeof source?.configKey === 'string') {
    const param = effect.configParams?.[source.configKey];
    if (typeof param?.value !== 'number') { errors.push(`${at}: configParams.${source.configKey} 不是数值，没法固化`); return null; }
    warnings.push(`${at}: configKey「${source.configKey}」按效果里声明的值 ${param.value} 固化成常量（今天的引擎没有配置参数幅度）`);
    return param.value;
  }
  errors.push(`${at}: 图幅度在今天的引擎里没有对应物，导不了；等引擎升级到 writes[] / modifiers[] 合同后用 GAS 运行时导出`);
  return null;
}

/**
 * 作者态的 writes[] + modifier_refs → 今天引擎的 modifiers[]（{ attribute, op, value }）。
 * 这是有损桥接：AddCurrent / AddBase → Add，SetCurrent / SetBase → Override，幅度一律固化成常量。
 */
export function effectToLegacyModifiers(effect, modifierIndex = new Map()) {
  const errors = [];
  const warnings = [];
  const modifiers = [];
  const id = effect.effect_id;
  (effect.writes || []).forEach((write, index) => {
    const at = `${id}.writes[${index}]`;
    const op = LEGACY_OP_FOR_WRITE[write.op];
    if (!op) { errors.push(`${at}: 未知写入操作 ${write.op}`); return; }
    const value = legacyValue(effect, write.source, at, errors, warnings);
    if (value !== null) modifiers.push({ attribute: write.attribute, op, value });
  });
  (effect.modifier_refs || []).forEach((name, index) => {
    const at = `${id}.modifier_refs[${index}]（${name}）`;
    const record = modifierIndex.get(name);
    if (!record) { errors.push(`${at}: 找不到修饰器定义`); return; }
    const source = record.source_kind === 'const' ? { const: record.const_value }
      : record.source_kind === 'configKey' ? { configKey: record.config_key }
        : record.source_kind === 'graph' ? { graph: record.magnitude_graph_id } : null;
    if (!source || typeof record.target_attribute_id !== 'string' || !record.target_attribute_id) { errors.push(`${at}: 修饰器定义不完整`); return; }
    const value = legacyValue(effect, source, at, errors, warnings);
    if (value !== null) modifiers.push({ attribute: record.target_attribute_id, op: 'Add', value });
  });
  if ((effect.modifiers || []).length) errors.push(`${id}.modifiers: 是旧写法的残留，导出器只认 writes[] + modifier_refs`);
  return { modifiers, errors, warnings };
}

/** 今天的引擎格式：EffectTemplateConfig，修改器只有 Add / Multiply / Override 三种。 */
export function effectToCSharp(effect, modifierIndex) {
  const { modifiers, ...rest } = effect;
  const output = { id: effect.effect_id };
  const bridged = effectToLegacyModifiers(effect, modifierIndex);
  EFFECT_FIELDS.forEach(key => { if (key !== 'modifiers' && rest[key] !== undefined) output[key] = clean(rest[key]); });
  if (bridged.modifiers.length) output.modifiers = bridged.modifiers;
  return output;
}

export function graphToCSharp(record) {
  if (record.action_id === DEPLOY_GRAPH.id) return DEPLOY_GRAPH;
  let definition;
  try { definition = typeof record.graph_definition === 'string' ? JSON.parse(record.graph_definition) : record.graph_definition; }
  catch { throw new Error(`${record.action_id}: graph_definition 不是有效 JSON`); }
  const graph = definition?.runtimeGraph || (definition?.entry && definition?.nodes?.every(node => node.op) ? definition : null);
  if (!graph) throw new Error(`${record.action_id}: 缺少 C# runtimeGraph；旧画布节点不能直接导出`);
  return clean({ ...graph, id: record.action_id, kind: 'Effect', outputs: graph.outputs || [] });
}

/**
 * 今天的引擎格式。effects 是作者态（writes[] + modifier_refs），modifierDefinitions 是被引用的修饰器定义。
 * 桥接不了的地方进 errors 阻断，有损但能表达的地方进 warnings 提示。
 */
export function buildRuntimeFiles(effects, actionGraphs, modifierDefinitions = []) {
  const errors = [];
  const warnings = [];
  const modifierIndex = new Map(modifierDefinitions.map((record) => [record.modifier_name, record]));
  const effectIds = new Set();
  effects.forEach((effect, index) => {
    if (!effect.effect_id) errors.push(`effects[${index}]: 缺少 effect_id`);
    if (effectIds.has(effect.effect_id)) errors.push(`Effect id 重复：${effect.effect_id}`);
    effectIds.add(effect.effect_id);
    const bridged = effectToLegacyModifiers(effect, modifierIndex);
    errors.push(...bridged.errors);
    warnings.push(...bridged.warnings);
    Object.entries(effect.configParams || {}).forEach(([key, param]) => {
      if (!CONFIG_TYPES.has(param?.type)) errors.push(`${effect.effect_id}.configParams.${key}: 不支持类型 ${param?.type || '(空)'}`);
      if (param?.value === undefined || param?.value === null || param?.value === '') errors.push(`${effect.effect_id}.configParams.${key}: value 缺失`);
    });
  });
  const referenced = new Set();
  effects.forEach(effect => {
    Object.values(effect.phaseGraphs || {}).forEach(phase => { if (phase?.pre) referenced.add(phase.pre); if (phase?.post) referenced.add(phase.post); });
    (effect.phaseListeners || []).forEach(listener => { if (listener.graphProgram) referenced.add(listener.graphProgram); });
  });
  const records = new Map(actionGraphs.map(graph => [graph.action_id, graph]));
  const graphIds = new Set([...referenced, ...(effects.some(e => e.presetType === 'DeployConsumeSource') ? [DEPLOY_GRAPH.id] : [])]);
  const graphs = [];
  graphIds.forEach(id => {
    if (id.startsWith('Builtin.')) return;
    const record = records.get(id) || (id === DEPLOY_GRAPH.id ? { action_id: id } : null);
    if (!record) { errors.push(`缺少 Graph：${id}`); return; }
    try {
      const graph = graphToCSharp(record);
      validateCSharpGraph(graph).forEach(message => errors.push(`${id}: ${message}`));
      graphs.push(graph);
    } catch (error) { errors.push(error.message); }
  });
  return { errors, warnings, effects: effects.map((effect) => effectToCSharp(effect, modifierIndex)), graphs };
}

export function downloadRuntimeJson(filename, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(url);
}