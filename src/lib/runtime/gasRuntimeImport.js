/**
 * GAS 运行时导入。把三个来源的数据转成导出器认的 JS 数据；只产出数据和问题报告，不写后端。
 *   1. 引擎现有的 GAS/attribute_constraints.json（clampToBase / min / max）
 *   2. LudotsJS 旧模型的属性记录（keys / input_mappings / final_calculation_data_graph_id / clamp_config）
 *   3. 引擎文件三件套（attributes / graphs / effects），用于导出再导入的往返校验
 * 需要人判断的地方一律列成 info 或 warning，不替作者做决定。
 */
import { issue } from '../gas/errors.js';
import { convertLegacyModifiers } from './gasRuntimeExport.js';
import { CORE_GRAPHS, STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from './coreGraphs.js';

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const CONSTRAINT_KEYS = ['clampToBase', 'min', 'max'];

/**
 * 引擎的 attribute_constraints.json → 属性定义。
 * clampToBase 的属性在旧引擎里同时充当「当前值」和「上限」，新模型放不下，拆成直写的 X 和计算型的 MaxX。
 */
export function importEngineAttributeConstraints(json) {
  const definitions = {};
  const issues = [];
  if (!isPlainObject(json)) {
    return { definitions, issues: [issue('error', 'attributes', '约束表不是对象', '文件内容应当是 { 属性名: 约束 }')] };
  }
  for (const [name, constraints] of Object.entries(json)) {
    const path = `attributes.${name}`;
    if (constraints === null) continue;
    if (!isPlainObject(constraints)) { issues.push(issue('error', path, '约束必须是对象', '写成 { clampToBase, min, max }')); continue; }
    let unknownKey = false;
    for (const key of Object.keys(constraints)) {
      if (!CONSTRAINT_KEYS.includes(key)) {
        issues.push(issue('error', `${path}.${key}`, `未知的约束字段 ${key}`, '约束只有 clampToBase、min、max'));
        unknownKey = true;
      }
    }
    // 有不认识的字段就不导入这一条，免得把看不懂的约束悄悄丢掉。
    if (unknownKey) continue;
    const bound = {};
    if (isNumber(constraints.min)) bound.min = { const: constraints.min };
    if (isNumber(constraints.max)) bound.max = { const: constraints.max };
    if (constraints.clampToBase === true) {
      definitions[name] = { mode: 'Direct', constraints: { min: bound.min ?? { const: 0 }, max: { attribute: `Max${name}` } } };
      definitions[`Max${name}`] = { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID, constraints: bound.max ? { max: bound.max } : undefined };
      issues.push(issue('info', path, `「${name}」原来用 clampToBase 把当前值和上限放在同一个属性上`, `拆成了直写的 ${name} 和计算型的 Max${name}；请确认上限属性的名字，并把原来挂在 ${name} 上的 Buff 改挂到上限属性`));
    } else {
      definitions[name] = { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID, constraints: Object.keys(bound).length ? bound : undefined };
      issues.push(issue('info', path, `「${name}」按计算型属性导入，公式用 Core 标准图`, '如果它是资源型属性，把定义改成 Direct 并把上限绑到另一个属性'));
    }
  }
  return { definitions, issues: Array.from(new Map(issues.map((item) => [`${item.field_path}|item.message}`, item])).values()) };
}

/**
 * LudotsJS 旧模型的属性记录 → 属性定义。旧模型的键分单值和数组两种：
 * 数组键直接变成通道；单值键除了底数以外在新模型里没有对应物，列出来让作者处理。
 */
export function importLegacyAttributeRecords(records, options = {}) {
  const definitions = {};
  const issues = [];
  const seen = new Set();
  for (const record of records || []) {
    const name = record.attribute_id;
    const path = `attributes.${name ?? '?'}`;
    if (typeof name !== 'string' || !name) { issues.push(issue('error', 'attributes[].attribute_id', '属性记录缺少 attribute_id', '填上唯一的 id')); continue; }
    if (seen.has(name)) { issues.push(issue('error', path, `属性 id 重复：${name}`, '旧数据里就有重复，保留一条')); continue; }
    seen.add(name);
    const channels = {};
    for (const key of record.keys || []) {
      if (key.type === 'array') channels[key.name] = {};
      else if (!/base/i.test(key.name)) issues.push(issue('warning', `${path}.keys.${key.name}`, `单值键 ${key.name} 在新模型里没有对应物`, '把它改成通道，或者把数值并进实体初值'));
    }
    const graphId = record.final_calculation_data_graph_id;
    if (typeof graphId !== 'string' || !graphId) issues.push(issue('error', `${path}.final_calculation_data_graph_id`, '缺少计算图', 'Computed 属性必须绑定 calcGraph'));
    if (Object.keys(channels).length === 0) issues.push(issue('warning', `${path}.keys`, '没有任何数组键，公式读不到通道贡献', '至少声明一个通道，通常叫 flat'));
    const definition = { mode: 'Computed', channels: Object.keys(channels).length ? channels : { flat: {} }, calcGraph: graphId };
    const clamp = record.clamp_config;
    if (clamp && clamp.enabled) {
      const constraints = {};
      if (isNumber(clamp.min_value)) constraints.min = { const: clamp.min_value };
      if (isNumber(clamp.max_value)) constraints.max = { const: clamp.max_value };
      if (clamp.min_key || clamp.max_key) issues.push(issue('warning', `${path}.clamp_config`, '旧模型能把上下限绑在键上，新模型的上下限只能是常量或别的属性', '绑键的约束没有导入，请改写成 { attribute } 或 { const }'));
      if (Object.keys(constraints).length) definition.constraints = constraints;
    }
    if (record.recovery_config?.enabled) issues.push(issue('info', `${path}.recovery_config`, '恢复行为不再属于属性层', '用 Infinite 加 Period 的 Effect 表达恢复'));
    if (record.default_base_value !== undefined) issues.push(issue('info', `${path}.default_base_value`, '默认底数是实体初值，不进属性定义', '把它写到实体模板的出生初值里'));
    definitions[name] = definition;
  }
  return { definitions, issues };
}

/**
 * 引擎合同里内联的 modifiers[] → 修饰器定义记录 + 效果记录里的 modifier_refs。
 * 引擎文件把持续的通道贡献内联在效果里；作者态按名字引用可复用的修饰器定义，所以这里给每条起名「效果id.mod序号」。
 */
function splitModifiers(engineEffects, issues) {
  const effects = [];
  const modifierDefinitions = [];
  for (const { id, modifiers, ...rest } of engineEffects) {
    const record = { effect_id: id, ...rest };
    if (Array.isArray(modifiers) && modifiers.length) record.modifier_refs = [];
    (modifiers || []).forEach((modifier, index) => {
      const name = `${id}.mod${index}`;
      const sourceKind = typeof modifier.source?.const === 'number' ? 'const'
        : typeof modifier.source?.configKey === 'string' ? 'configKey'
          : typeof modifier.source?.graph === 'string' ? 'graph' : null;
      if (!sourceKind) { issues.push(issue('error', `effects.${id}.modifiers[${index}].source`, 'source 必须恰好是 const、configKey、graph 之一', '只保留一种来源')); return; }
      modifierDefinitions.push({
        modifier_name: name,
        description: `从引擎效果 ${id} 导入`,
        target_attribute_id: modifier.attribute,
        channel: modifier.channel,
        eval_mode: modifier.eval ?? 'Snapshot',
        source_kind: sourceKind,
        const_value: sourceKind === 'const' ? modifier.source.const : undefined,
        config_key: sourceKind === 'configKey' ? modifier.source.configKey : '',
        magnitude_graph_id: sourceKind === 'graph' ? modifier.source.graph : '',
        is_active: true,
      });
      record.modifier_refs.push(name);
    });
    effects.push(record);
  }
  return { effects, modifierDefinitions, issues };
}

/** 引擎的 effects.json → 作者态的效果记录 + 修饰器定义。旧的三算子修改器按目标属性的模式映射后，同样拆成引用。 */
export function importEngineEffects(effectsJson, definitions = {}) {
  const issues = [];
  const engineEffects = [];
  for (const effect of effectsJson || []) {
    const { id, modifiers, ...rest } = effect;
    const legacy = (modifiers || []).some((modifier) => 'op' in modifier || !('channel' in modifier));
    if (!legacy) { engineEffects.push(effect); continue; }
    const unknownMode = (modifiers || []).some((modifier) => !definitions[modifier.attribute]);
    if (unknownMode) issues.push(issue('info', `effects.${id}.modifiers`, '有修改器指向尚未导入的属性，按计算型属性映射', '导入属性定义后重新导出即可得到准确结果'));
    const mapped = convertLegacyModifiers({ effect_id: id, lifetime: effect.lifetime, modifiers }, definitions, issues);
    engineEffects.push({ ...rest, id, ...(mapped.writes.length ? { writes: mapped.writes } : {}), ...(mapped.modifiers.length ? { modifiers: mapped.modifiers } : {}) });
  }
  const split = splitModifiers(engineEffects, issues);
  return split;
}

/** 引擎文件三件套 → 导出器的输入。Core 标准图由导出器自己补，这里不重复带。 */
export function importGasRuntimeFiles(files = {}) {
  const attributesFile = files['GAS/attributes.json'];
  const graphsFile = files['GAS/graphs.json'];
  const effectsFile = files['GAS/effects.json'];
  const issues = [];
  if (!isPlainObject(attributesFile)) issues.push(issue('error', 'GAS/attributes.json', '缺少属性定义表', '导出包里应当有 GAS/attributes.json'));
  const attributes = Object.entries(attributesFile || {}).map(([attribute_id, definition]) => ({ attribute_id, ...definition }));
  const graphs = (Array.isArray(graphsFile) ? graphsFile : [])
    .filter((graph) => !(graph.id in CORE_GRAPHS))
    .map((graph) => ({ graph_id: graph.id, kind: graph.kind, graph_definition: graph }));
  const { effects, modifierDefinitions } = splitModifiers(Array.isArray(effectsFile) ? effectsFile : [], issues);
  return { package: { attributes, graphs, effects, modifierDefinitions }, issues };
}
