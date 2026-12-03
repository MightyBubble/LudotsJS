/**
 * GAS 运行时导出（合同格式）。把 LudotsJS 里的属性定义、图、效果导出成三份引擎文件：
 *   GAS/attributes.json  属性定义表
 *   GAS/graphs.json      属性公式、变体、钳制图、事件规则图、幅度图（Formula 与 Validation 两种图种）
 *   GAS/effects.json     效果模板，修改器拆成 writes[]（提交点或周期拍的写入）和 modifiers[]（持续的通道贡献）
 *
 * 导出前整包编译一遍：任何一处不合法都阻断导出，并把问题逐条列出来。
 * 这里导出的是最终方案的合同格式，对应 C# 侧做完属性层改造之后的引擎；今天的引擎继续用 ludotsRuntimeExport.js。
 */
import { compileDefinitions } from '../gas/definitions.js';
import { listUnconfirmedOps } from '../gas/formulaCompiler.js';
import { ContractError, issue } from '../gas/errors.js';
import { validateEffectTemplateBlocks } from '../gas/effectTemplateBlocks.js';
import { toEngineGraph } from './graphAdapter.js';
import { CORE_GRAPHS } from './coreGraphs.js';
import { normalizeModifierRecord, modifierToContract } from './attributeRecordAdapter.js';

export const ATTRIBUTE_EXPORT_KEYS = ['name', 'description', 'defaultBaseValue', 'mode', 'channels', 'calcGraph', 'variants', 'constraints', 'events'];
export const EFFECT_PASSTHROUGH_FIELDS = [
  'categories', 'presetType', 'lifetime', 'participatesInResponse', 'expireCondition', 'duration', 'targetQuery', 'targetFilter',
  'targetDispatch', 'projectile', 'unitCreation', 'displacement', 'relation', 'revealArea', 'submitOrderFromBlackboard',
  'progression', 'phaseGraphs', 'phaseListeners', 'configParams', 'grantedTags', 'stack',
];
export const WRITE_OPS = ['AddCurrent', 'SetCurrent', 'AddBase', 'SetBase'];
/** 旧效果的 op 到通道的对应关系。旧模型只有这三个算子，资产里只用过 Add。 */
export const LEGACY_CHANNEL_FOR_OP = { Add: 'flat', Multiply: 'mul', Override: 'override' };
const MAGNITUDE_EVALS = ['Snapshot', 'Live'];

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const error = (field_path, message, fix) => issue('error', field_path, message, fix);

const clean = (value) => {
  if (Array.isArray(value)) return value.map(clean);
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, clean(v)]));
  }
  return value;
};

/** 属性定义既可以是 { 名字: 定义 }，也可以是带 attribute_id 的记录数组。 */
export function normalizeAttributeRecords(attributes) {
  const definitions = {};
  const issues = [];
  if (isPlainObject(attributes)) {
    for (const [name, def] of Object.entries(attributes)) definitions[name] = def;
  } else if (Array.isArray(attributes)) {
    attributes.forEach((record, index) => {
      const name = record.attribute_id ?? record.attribute;
      if (typeof name !== 'string' || !name) { issues.push(error(`attributes[${index}].attribute_id`, '属性记录缺少 attribute_id', '填上唯一的属性 id')); return; }
      if (name in definitions) { issues.push(error(`attributes[${index}].attribute_id`, `属性 id 重复：${name}`, '每个属性只能有一条定义')); return; }
      definitions[name] = Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'attribute_id' && key !== 'id' && key !== 'created_at' && key !== 'updated_at'));
    });
  }
  return { definitions, issues };
}

function normalizeGraphRecords(graphs) {
  if (Array.isArray(graphs)) return graphs;
  if (isPlainObject(graphs)) return Object.entries(graphs).map(([graph_id, definition]) => (isPlainObject(definition) && definition.graph_definition !== undefined ? definition : { graph_id, graph_definition: definition }));
  return [];
}

/** 从定义表里收集所有被引用的图 id。 */
function referencedGraphIds(definitions) {
  const ids = new Set();
  for (const def of Object.values(definitions)) {
    if (typeof def.calcGraph === 'string') ids.add(def.calcGraph);
    for (const id of Object.values(def.variants || {})) if (typeof id === 'string') ids.add(id);
    if (typeof def.constraints?.clampGraph === 'string') ids.add(def.constraints.clampGraph);
    for (const rule of Object.values(def.events?.rules || {})) if (typeof rule.conditionGraph === 'string') ids.add(rule.conditionGraph);
  }
  return ids;
}

/** 扫一遍效果，把幅度用到的图都登记成幅度图：writes 里的图幅度，以及引用的修饰器定义里的幅度图。 */
function collectMagnitudeGraphIds(effects, modifierIndex) {
  const ids = new Set();
  for (const effect of effects || []) {
    for (const write of effect.writes || []) {
      if (typeof write.source?.graph === 'string') ids.add(write.source.graph);
    }
    for (const name of effect.modifier_refs || []) {
      const record = modifierIndex.get(name);
      if (record?.source_kind === 'graph' && typeof record.magnitude_graph_id === 'string') ids.add(record.magnitude_graph_id);
    }
  }
  return [...ids].sort();
}

/**
 * 修饰器定义按名字建索引。名字是 Effect.modifier_refs 引用的键，重复了引用就指不清。
 */
export function indexModifierDefinitions(modifierDefinitions, issues) {
  const index = new Map();
  (modifierDefinitions || []).forEach((record, i) => {
    const name = typeof record === 'string' ? record : record?.modifier_name;
    if (typeof name !== 'string' || !name) { issues.push(error(`modifierDefinitions[${i}].modifier_name`, '修饰器定义缺少 modifier_name', '填一个全局唯一的名字')); return; }
    if (index.has(name)) { issues.push(error(`modifierDefinitions[${i}].modifier_name`, `修饰器名字重复：${name}`, '名字是 Effect.modifier_refs 引用的键，全局唯一')); return; }
    index.set(name, normalizeModifierRecord(record));
  });
  return index;
}

/**
 * 校验一条引擎合同的 modifiers[] 项（持续的通道贡献），context 是 { definitions, durable, configParams }。
 * 编辑器的实时校验和导出器共用这一份规则。
 */
export function validateContractModifier(modifier, path, context, issues) {
  let ok = true;
  const def = context.definitions[modifier.attribute];
  if (!def) { issues.push(error(`${path}.attribute`, `属性 ${modifier.attribute} 没有定义`, '先在属性定义表里声明')); return false; }
  if (def.mode !== 'Computed') { issues.push(error(`${path}.attribute`, `持续修改器只能指向 Computed 属性，${modifier.attribute} 是 ${def.mode}`, '资源型属性请通过它的上限属性来加成')); ok = false; }
  if (typeof modifier.channel !== 'string' || !(modifier.channel in (def.channels || {}))) { issues.push(error(`${path}.channel`, `属性 ${modifier.attribute} 没有声明通道「${modifier.channel}」`, '在属性定义的 channels 里加上这个通道')); ok = false; }
  if (!context.durable) issues.push(error(path, 'Instant 效果不能挂持续的通道修改器', '持续修改器只属于 After / Infinite 效果；即时的改动写进 writes'));
  // configParams 没给（单独校验一条修饰器定义时）就不查参数键：那取决于引用它的效果。
  if (modifier.source && typeof modifier.source.configKey === 'string' && context.configParams && !(modifier.source.configKey in context.configParams)) {
    issues.push(error(`${path}.source.configKey`, `效果没有声明配置参数「${modifier.source.configKey}」`, '在效果的 configParams 里声明这个键'));
    ok = false;
  }
  return validateSource(null, `${path}.source`, modifier.source, issues, true, modifier.eval) && ok;
}

/**
 * 旧效果的 { attribute, op, value } 修改器，按目标属性的模式映射成 writes 或 modifiers。
 * 只给导入器和一次性数据迁移用；导出器本身不再接受这种写法。
 */
export function convertLegacyModifiers(effect, definitions, issues) {
  const durable = effect.lifetime !== 'Instant';
  const writes = [];
  const modifiers = [];
  (effect.modifiers || []).forEach((modifier, index) => {
    const path = `effects.${effect.effect_id}.modifiers[${index}]`;
    const def = definitions[modifier.attribute];
    if (!def) { issues.push(error(`${path}.attribute`, `属性 ${modifier.attribute} 没有定义`, '先在属性定义表里声明')); return; }
    const computed = def.mode === 'Computed';
    if (!durable) {
      if (modifier.op === 'Add') writes.push({ attribute: modifier.attribute, op: computed ? 'AddBase' : 'AddCurrent', source: { const: modifier.value } });
      else if (modifier.op === 'Override') writes.push({ attribute: modifier.attribute, op: computed ? 'SetBase' : 'SetCurrent', source: { const: modifier.value } });
      else issues.push(error(`${path}.op`, '即时效果的 Multiply 在新合同里没有对应的写法', '改用 Effect 图按当前值计算，或者拆成 AddCurrent'));
      return;
    }
    if (!computed) { issues.push(error(`${path}.attribute`, `持续修改器只能指向 Computed 属性，${modifier.attribute} 是 Direct`, '资源型属性请通过它的上限属性来加成')); return; }
    const channel = LEGACY_CHANNEL_FOR_OP[modifier.op];
    if (!channel || !(channel in (def.channels || {}))) { issues.push(error(`${path}.op`, `属性 ${modifier.attribute} 没有声明通道「${modifier.op}」对应的 ${channel}`, '在属性定义的 channels 里加上这个通道')); return; }
    modifiers.push({ attribute: modifier.attribute, channel, eval: 'Snapshot', source: { const: modifier.value } });
  });
  return { writes, modifiers };
}

function validateWrite(effect, index, write, definitions, issues) {
  const path = `effects.${effect.effect_id}.writes[${index}]`;
  const def = definitions[write.attribute];
  if (!def) { issues.push(error(`${path}.attribute`, `属性 ${write.attribute} 没有定义`, '先在属性定义表里声明')); return false; }
  if (!WRITE_OPS.includes(write.op)) { issues.push(error(`${path}.op`, `未知的写入操作 ${write.op}`, `只能是 ${WRITE_OPS.join('、')}`)); return false; }
  const needsDirect = write.op.endsWith('Current');
  if (needsDirect && def.mode !== 'Direct') { issues.push(error(`${path}.op`, `${write.op} 只能用于 Direct 属性，${write.attribute} 是 ${def.mode}`, '改用 AddBase / SetBase')); return false; }
  if (!needsDirect && def.mode !== 'Computed') { issues.push(error(`${path}.op`, `${write.op} 只能用于 Computed 属性，${write.attribute} 是 ${def.mode}`, '改用 AddCurrent / SetCurrent')); return false; }
  return validateSource(effect, path, write.source, issues);
}

/**
 * 校验幅度源。writes 的图幅度总是在写入时求值，不需要 eval；
 * 持续的 modifiers 用图时必须声明 eval（Snapshot 或 Live）。
 */
function validateSource(effect, path, source, issues, requireEval = false, evalValue) {
  if (!isPlainObject(source)) { issues.push(error(path, '缺少 source', '写成 { const } 、{ configKey } 或 { graph, eval }')); return false; }
  const given = ['const', 'configKey', 'graph'].filter((key) => key in source);
  if (given.length !== 1) { issues.push(error(path, 'source 必须恰好是 const、configKey、graph 之一', '只保留一种来源'));
    return false; }
  if (given[0] === 'const' && !isNumber(source.const)) { issues.push(error(`${path}.const`, 'const 必须是有限数值', '填一个数')); return false; }
  if (given[0] === 'configKey' && typeof source.configKey !== 'string') { issues.push(error(`${path}.configKey`, 'configKey 必须是参数名', '填效果 configParams 里的键')); return false; }
  if (given[0] === 'graph') {
    if (typeof source.graph !== 'string') { issues.push(error(`${path}.graph`, 'graph 必须是图 id', '填一张幅度图的 id')); return false; }
    if (requireEval && !MAGNITUDE_EVALS.includes(evalValue)) {
      issues.push(error(`${path}.eval`, '图幅度必须声明 eval', 'Snapshot 表示施加时求值一次，Live 表示每次重算都求值'));
      return false;
    }
  }
  return true;
}

/**
 * 把一条效果记录转成沙盘运行时用的模板：writes[] 内联，modifier_refs 按名字展开成 modifiers[]。
 * context 是 { definitions, modifierIndex }。导出走 buildGasRuntimeFiles，不经过这里。
 */
export function toEffectTemplate(effect, context, issues = []) {
  return convertEffect(effect, context.definitions, issues, context.modifierIndex);
}

function convertEffect(effect, definitions, issues, modifierIndex) {
  const id = effect.effect_id;
  if (typeof id !== 'string' || !id) { issues.push(error('effects[].effect_id', '效果缺少 effect_id', '填上唯一的 id')); return null; }
  const durable = effect.lifetime !== 'Instant';
  if (!['Instant', 'After', 'Infinite'].includes(effect.lifetime)) issues.push(error(`effects.${id}.lifetime`, `未知的效果生命周期：${effect.lifetime}`, 'Instant、After、Infinite 三选一'));
  const converted = { id };
  EFFECT_PASSTHROUGH_FIELDS.forEach((key) => { if (effect[key] !== undefined) converted[key] = effect[key]; });
  // 效果分类在记录里叫 tags，引擎叫 categories：引擎遇到 tags 键直接拒收（EffectTemplateLoader.RejectForbiddenFields）。
  if (effect.tags !== undefined) converted.categories = effect.tags;

  if ((effect.modifiers || []).length) {
    issues.push(error(`effects.${id}.modifiers`, 'modifiers[] 是旧的写法（Add / Multiply / Override），引擎新合同不认', '即时的改动写进 writes[]；持续的通道贡献在修饰器定义里建好，再用 modifier_refs 引用'));
  }

  const writes = (effect.writes || []).map((write) => clean({ attribute: write.attribute, op: write.op, source: write.source }));
  writes.forEach((write, index) => validateWrite(effect, index, write, definitions, issues));

  // 持续的通道贡献按名字引用修饰器定义，导出时内联进 modifiers[]。
  const refs = effect.modifier_refs;
  if (refs !== undefined && !Array.isArray(refs)) issues.push(error(`effects.${id}.modifier_refs`, 'modifier_refs 必须是修饰器名字的数组', '写成 [ "修饰器名" ]'));
  const modifiers = [];
  (Array.isArray(refs) ? refs : []).forEach((name, index) => {
    const path = `effects.${id}.modifier_refs[${index}]`;
    const record = typeof name === 'string' ? modifierIndex.get(name) : undefined;
    if (!record) { issues.push(error(path, `找不到修饰器「${typeof name === 'string' ? name : ''}」`, '先在修饰器定义里建好，名字要完全一致')); return; }
    if (!record.is_active) { issues.push(error(path, `修饰器「${name}」已停用`, '启用它，或者从这条效果里移除引用')); return; }
    const result = modifierToContract(record, index, `effects.${id}.modifier_refs`);
    if (result.error) { issues.push(result.error); return; }
    if (validateContractModifier(result.modifier, `effects.${id}.modifiers[${index}]`, { definitions, durable, configParams: effect.configParams ?? {} }, issues)) modifiers.push(clean(result.modifier));
  });
  if (writes.length) converted.writes = writes;
  if (modifiers.length) converted.modifiers = modifiers;
  return converted;
}

/**
 * 构建三份引擎文件。输入：
 *   attributes           { 名字: 定义 } 或带 attribute_id 的定义记录数组（引擎合同的 camelCase 键名）
 *   graphs               图记录数组（graph_id 加 graph_definition），或 { 图 id: 定义 }；通用数据图（usage = general）不进合同，跳过
 *   effects              效果记录数组：writes[] 内联，持续的通道贡献用 modifier_refs 按名字引用
 *   modifierDefinitions  修饰器定义记录数组，被 modifier_refs 引用
 * 返回 { issues, blocked, files, extensionOps, summary }。blocked 为真时 files 是 null。
 */
export function buildGasRuntimeFiles(input = {}) {
  const issues = [];
  const { definitions, issues: attributeIssues } = normalizeAttributeRecords(input.attributes);
  issues.push(...attributeIssues);
  const effects = Array.isArray(input.effects) ? input.effects : [];
  const modifierIndex = indexModifierDefinitions(input.modifierDefinitions, issues);

  const engineGraphs = {};
  normalizeGraphRecords(input.graphs).forEach((record) => {
    if (record.usage === 'general') return;
    const id = record.graph_id ?? record.id;
    if (id in CORE_GRAPHS) return;
    const { graph, issues: graphIssues } = toEngineGraph(record);
    issues.push(...graphIssues);
    if (graph) engineGraphs[id] = graph;
  });
  const magnitudeGraphIds = collectMagnitudeGraphIds(effects, modifierIndex);
  const referenced = [...referencedGraphIds(definitions), ...magnitudeGraphIds].filter((id) => !(id in CORE_GRAPHS));
  referenced.forEach((id) => {
    if (!(id in engineGraphs)) issues.push(error('graphs', `找不到被引用的图「${id}」`, '确认图已存在，id 要完全一致；Core 标准图的 id 以 LudotsCore.Graph 开头'));
  });

  let schema = null;
  try {
    schema = compileDefinitions(definitions, { ...CORE_GRAPHS, ...engineGraphs }, { magnitudeGraphIds });
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    issues.push(...error.issues);
  }
  // Instant 效果没有叠层，它的 writes 不能用读 LoadEffectStack 的幅度图；Live 图不能读它自己挂的属性。
  if (schema) {
    effects.forEach((effect) => {
      if (effect?.lifetime === 'Instant') {
        (effect.writes || []).forEach((write, index) => {
          const program = write?.source && typeof write.source.graph === 'string' ? schema.magnitudePrograms.get(write.source.graph) : null;
          if (program?.readsStack) issues.push(error(`effects.${effect.effect_id}.writes[${index}].source.graph`, `Instant 效果没有叠层，幅度图「${write.source.graph}」不能读 LoadEffectStack`, '换一张不读叠层数的幅度图，或把效果改成 After / Infinite'));
        });
      }
      (Array.isArray(effect?.modifier_refs) ? effect.modifier_refs : []).forEach((name, index) => {
        const record = modifierIndex.get(name);
        const program = record?.source_kind === 'graph' && typeof record.magnitude_graph_id === 'string' ? schema.magnitudePrograms.get(record.magnitude_graph_id) : null;
        const attrId = record ? schema.ids.get(record.target_attribute_id) : undefined;
        if (record?.eval_mode === 'Live' && program && attrId !== undefined && program.deps.attributes.includes(attrId)) {
          issues.push(error(`effects.${effect.effect_id}.modifier_refs[${index}]`, `Live 幅度图「${record.magnitude_graph_id}」读了它自己挂的属性「${record.target_attribute_id}」，每次重算都会自己激发自己`, 'Live 图只读别的属性、标签、叠层数和配置参数'));
        }
      });
    });
  }

  const engineEffects = [];
  effects.forEach((effect) => {
    const converted = convertEffect(effect, definitions, issues, modifierIndex);
    if (converted) engineEffects.push(converted);
  });

  // 各预设块的内部规则在导出前按同一份规则再查一遍（effectTemplateBlocks.js，对齐 C# EffectTemplateLoader）：
  // 编辑器实时校验、运行时施加和导出必须同判，引擎装不下的效果不许导出。包内自带效果和图的登记表，引用存在性也查。
  const blockRefs = {
    effects,
    actionGraphs: normalizeGraphRecords(input.graphs).map((record) => ({ action_id: record.graph_id ?? record.id })),
  };
  effects.forEach((effect) => {
    validateEffectTemplateBlocks(effect, blockRefs).forEach((item) => {
      issues.push({ ...item, field_path: `effects.${effect.effect_id}.${item.field_path}` });
    });
  });

  const blocked = issues.some((item) => item.severity === 'error');
  if (blocked) return { issues, blocked: true, files: null, extensionOps: [], summary: null };

  const allReferenced = [...new Set([...referencedGraphIds(definitions), ...magnitudeGraphIds])].sort((a, b) => a.localeCompare(b));
  const graphsFile = allReferenced.map((id) => (id in CORE_GRAPHS ? CORE_GRAPHS[id] : engineGraphs[id]));
  const attributesFile = {};
  Object.keys(definitions).sort().forEach((name) => {
    attributesFile[name] = clean(Object.fromEntries(ATTRIBUTE_EXPORT_KEYS.filter((key) => definitions[name][key] !== undefined).map((key) => [key, definitions[name][key]])));
  });
  const seenPlanned = new Map();
  for (const program of schema.programs) {
    for (const entry of listUnconfirmedOps(program)) seenPlanned.set(entry.name, entry.csharp);
  }
  return {
    issues,
    blocked: false,
    files: {
      'GAS/attributes.json': attributesFile,
      'GAS/graphs.json': graphsFile,
      'GAS/effects.json': engineEffects.sort((a, b) => a.id.localeCompare(b.id)),
    },
    extensionOps: [...seenPlanned].map(([name, csharp]) => ({ name, csharp })).sort((a, b) => a.name.localeCompare(b.name)),
    summary: {
      attributes: Object.keys(attributesFile).length,
      computed: Object.values(attributesFile).filter((def) => def.mode === 'Computed').length,
      direct: Object.values(attributesFile).filter((def) => def.mode === 'Direct').length,
      graphs: graphsFile.length,
      coreGraphs: graphsFile.filter((graph) => graph.id in CORE_GRAPHS).length,
      effects: engineEffects.length,
      writes: engineEffects.reduce((n, effect) => n + (effect.writes?.length || 0), 0),
      modifiers: engineEffects.reduce((n, effect) => n + (effect.modifiers?.length || 0), 0),
    },
  };
}
