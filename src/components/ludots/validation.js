import { EFFECT_PRESET_TYPES } from './effectPresetTypes';
import { EFFECT_PRESETS, requiredPresetFields } from './effectPresetDefinitions';
import { modifierToContract, normalizeModifierRecord } from '@/lib/runtime/attributeRecordAdapter';
import { validateContractModifier } from '@/lib/runtime/gasRuntimeExport';
import { validateEffectTemplate } from '@/lib/gas/effectRuntime';
import { validateEffectTemplateBlocks } from '@/lib/gas/effectTemplateBlocks';
import { getGlobalTableRows, LUDOTS_TABLE_IDS } from './globalTableRefs';

const issue = (severity, field_path, message, fix) => ({ severity, field_path, message, fix });
/** C# ExecItemKind 的 9 种执行项：引擎装载白名单，编辑器的可选列表和这里的校验都以它为准。 */
const ABILITY_EXEC_ITEM_KINDS = ['EffectClip','TagClip','TagClipTarget','EffectSignal','EventSignal','TagSignal','TagSignalTarget','EventGate','End'];

/** Effect 校验：严格对应 C# EffectTemplateConfig / EffectTemplateLoader。 */
export function validateEffect(effect, refs = {}) {
  const out = [];
  const effectIds = new Set((refs.effects || []).map(e => e.effect_id));
  const preset = EFFECT_PRESETS[effect.presetType] || EFFECT_PRESETS.None;
  if (!effect.effect_id) out.push(issue('error', 'effect_id', '缺少 C# id', '填写唯一 ID'));
  if (!EFFECT_PRESET_TYPES.includes(effect.presetType)) out.push(issue('error', 'presetType', '不是 C# EffectPresetType', '选择有效枚举'));
  if (!preset.allowedLifetimes.includes(effect.lifetime)) out.push(issue('error', 'lifetime', '不符合 preset_types.json 的 allowedLifetimes', `选择 ${preset.allowedLifetimes.join(' / ')}`));
  const isList = (field) => field === 'writes' || field === 'modifier_refs';
  // 预设必须带的块以生命周期为准（Buff 的 duration 只在 After 时必填）。
  requiredPresetFields(effect.presetType, effect.lifetime).forEach(field => { if (isList(field) ? !(effect[field] || []).length : effect[field] == null) out.push(issue('error', field, `${effect.presetType} 需要 ${field}`, '配置 Preset 必需字段')); });
  (preset.anyOf || []).forEach(group => { if (!group.some(field => (effect[field] || []).length)) out.push(issue('error', group[0], `${effect.presetType} 至少要配 ${group.join(' 或 ')} 中的一样`, '加一条持续通道贡献，或一条属性写入')); });
  if (effect.participatesInResponse === undefined) out.push(issue('error', 'participatesInResponse', '必须明确是否参与响应', '设置 true 或 false'));
  if ((effect.tags || []).length > 1) out.push(issue('error', 'tags', 'C# Loader 最多允许一个顶层 tag', '只保留一个 tag'));
  // duration、stack、grantedTags、expireCondition、configParams 的结构规则和运行时同一份（对齐 C# EffectTemplateLoader）。
  out.push(...validateEffectTemplate(
    { lifetime: effect.lifetime, duration: effect.duration, stack: effect.stack, grantedTags: effect.grantedTags, expireCondition: effect.expireCondition, configParams: effect.configParams },
    { requireId: false },
  ));
  if (effect.modifiers?.length) out.push(issue('error', 'modifiers', 'modifiers[] 是旧写法（Add / Multiply / Override），引擎新合同不认', '即时的改动写进 writes[]；持续的通道贡献用 modifier_refs 引用修饰器定义'));

  // 属性写入 writes[] 和持续通道贡献 modifier_refs：规则和导出器共用同一份。
  const definitions = Object.fromEntries((refs.attributes || []).filter(a => a.attribute_id).map(a => [a.attribute_id, { mode: a.mode, channels: a.channels || {} }]));
  const durable = effect.lifetime !== 'Instant';
  const configParams = effect.configParams || {};
  const magnitudeGraphIds = new Set((refs.dataGraphs || []).filter(graph => graph.usage === 'curve').map(graph => graph.graph_id));
  const WRITE_OPS = ['AddCurrent', 'SetCurrent', 'AddBase', 'SetBase'];
  (effect.writes || []).forEach((write, i) => {
    const path = `writes[${i}]`;
    const def = definitions[write.attribute];
    if (!def) { out.push(issue('error', `${path}.attribute`, '属性引用无效', '选择现有 Attribute')); return; }
    if (!WRITE_OPS.includes(write.op)) { out.push(issue('error', `${path}.op`, '写入操作无效', 'AddCurrent / SetCurrent / AddBase / SetBase 之一')); return; }
    const writesCurrent = write.op.endsWith('Current');
    if (writesCurrent && def.mode !== 'Direct') out.push(issue('error', `${path}.op`, `${write.op} 只能用于 Direct 属性，${write.attribute} 是 ${def.mode || '未声明模式'}`, '改用 AddBase / SetBase'));
    if (!writesCurrent && def.mode !== 'Computed') out.push(issue('error', `${path}.op`, `${write.op} 只能用于 Computed 属性，${write.attribute} 是 ${def.mode || '未声明模式'}`, '改用 AddCurrent / SetCurrent'));
    const source = write.source || {};
    const given = ['const', 'configKey', 'graph'].filter(key => key in source);
    if (given.length !== 1) out.push(issue('error', `${path}.source`, 'source 必须恰好是 const、configKey、graph 之一', '只保留一种来源'));
    else if (given[0] === 'const' && !(typeof source.const === 'number' && Number.isFinite(source.const))) out.push(issue('error', `${path}.source.const`, 'const 必须是有限数值', '填一个数'));
    else if (given[0] === 'configKey' && !(typeof source.configKey === 'string' && source.configKey in configParams)) out.push(issue('error', `${path}.source.configKey`, `效果没有声明配置参数「${source.configKey}」`, '在效果的 configParams 里声明这个键'));
    else if (given[0] === 'graph' && !magnitudeGraphIds.has(source.graph)) out.push(issue('error', `${path}.source.graph`, `找不到幅度图「${source.graph}」`, '选一张用途为「曲线 / 幅度」的数据图'));
  });
  const modifierByName = new Map((refs.modifierDefinitions || []).map(record => [record.modifier_name, record]));
  (effect.modifier_refs || []).forEach((name, i) => {
    const path = `modifier_refs[${i}]`;
    const record = modifierByName.get(name);
    if (!record) { out.push(issue('error', path, `找不到修饰器「${name}」`, '先在修饰器定义里建好，名字要完全一致')); return; }
    if (record.is_active === false) out.push(issue('error', path, `修饰器「${name}」已停用`, '启用它，或者移除这条引用'));
    const converted = modifierToContract(normalizeModifierRecord(record), i, 'modifier_refs');
    if (converted.error) { out.push({ ...converted.error, field_path: `${path}.${converted.error.field_path.split('.').pop()}` }); return; }
    validateContractModifier(converted.modifier, `modifiers[${i}]`, { definitions, durable, configParams }, out);
  });
  // 各预设块的内部规则（块与预设的对应、必填子字段、枚举、互斥、范围）和运行时 / 导出器同一份；
  // 效果、动作图、标签的引用存在性在这里对着整包查；分发预设对着全局常量里的分发预设表查。
  const dispatchPresets = getGlobalTableRows(refs.constants, LUDOTS_TABLE_IDS.targetDispatchPresets).map(item => item.constant_key);
  out.push(...validateEffectTemplateBlocks(effect, { ...refs, dispatchPresets }));
  // 配置参数：类型决定 value 的形状。EffectTemplate 必须指向存在的效果模板（C# 查不到模板 id 就装载失败）。
  Object.entries(effect.configParams || {}).forEach(([key, param]) => {
    if (!param || typeof param !== 'object') return;
    if (param.type === 'EffectTemplate' && (typeof param.value !== 'string' || !effectIds.has(param.value))) out.push(issue('error', `configParams.${key}.value`, `引用了不存在的效果模板「${param.value}」`, '选择现有的 Effect'));
  });
  const cp = effect.configParams || {};
  if (effect.presetType === 'ApplyForce2D' && (!cp['_ep.forceXTargetAttrId'] || !cp['_ep.forceYTargetAttrId'])) out.push(issue('error', 'configParams', 'ApplyForce2D 缺少两个目标 Attribute 参数', '配置 ForceParams'));
  if (effect.presetType === 'Exchange' && !cp['_ep.exchangeOperationId']) out.push(issue('error', 'configParams._ep.exchangeOperationId', 'Exchange 缺少 operation', '配置保留参数'));
  if (effect.presetType === 'DeployConsumeSource' && (!cp['_ep.targetEntityTemplate'] || !cp['_ep.lifecycleAttributeValueSource'] || ![0,1,2,3].some(i => cp[`_ep.lifecycleAttribute${i}`]))) out.push(issue('error', 'configParams', 'DeployConsumeSource 保留参数不完整', '配置模板、值来源和至少一个 Attribute'));
  return out;
}

export function validateAbility(ability, refs = {}) {
  const out = [];
  const effectIds = new Set((refs.effects || []).map(effect => effect.effect_id));
  const graphIds = new Set([...(refs.actionGraphs || []).map(graph => graph.action_id), ...(refs.dataGraphs || []).map(graph => graph.graph_id)]);
  if (!ability.ability_id) out.push(issue('error', 'ability_id', '缺少 GAS ability id', '填写唯一 id'));
  if (!ability.exec?.clockId) out.push(issue('error', 'exec.clockId', 'AbilityExecLoader 要求 clockId', '填写 FixedFrame 等有效时钟'));
  if (!Array.isArray(ability.exec?.items)) out.push(issue('error', 'exec.items', 'AbilityExecLoader 要求 items 数组', '至少添加 End item'));
  if ((ability.exec?.items || []).length > 16) out.push(issue('error', 'exec.items', '超过 AbilityExecSpec.MAX_ITEMS 16', '减少 Exec Item'));
  if ((ability.exec?.callerParams || []).length > 4) out.push(issue('error', 'exec.callerParams', '超过 AbilityExecCallerParamsPool.MAX_SETS 4', '减少调用参数组'));
  (ability.exec?.items || []).forEach((item, index) => {
    if (!item.kind) out.push(issue('error', `exec.items[${index}].kind`, '缺少 ExecItemKind', '选择原生 kind'));
    // 引擎装载白名单只有 9 种执行项（C# ExecItemKind）：编辑器里的 GraphSignal / InputGate / TargetCollectionGate 装载会被拒，保存时就拦下。
    else if (!ABILITY_EXEC_ITEM_KINDS.includes(item.kind)) out.push(issue('error', `exec.items[${index}].kind`, `不在引擎执行项白名单：${item.kind}`, '换成引擎的 9 种执行项之一；时间轴里的图逻辑用激活前置图或效果阶段图'));
    if (!Number.isInteger(item.tick)) out.push(issue('error', `exec.items[${index}].tick`, 'tick 必须是整数', '填写执行 tick'));
    if (['EffectClip','EffectSignal'].includes(item.kind) && (!item.template || !effectIds.has(item.template))) out.push(issue('error', `exec.items[${index}].template`, 'Effect 模板引用无效', '选择现有 Effect'));
  });
  // 引擎契约已不含 onActivateEffects（C# AbilityExecLoader 对这个字段直接报错）：激活瞬间挂的效果写进 exec.items 里 tick = 0 的 EffectSignal。
  if ((ability.onActivateEffects || []).length) out.push(issue('error', 'onActivateEffects', '引擎契约不含 onActivateEffects，带它的技能装载失败', '把效果写进 exec.items 里 tick = 0 的 EffectSignal，并清空这个字段'));
  if ((ability.toggleSpec?.activeEffects || []).length > 4) out.push(issue('error', 'toggleSpec.activeEffects', '超过 C# 容量 4', '减少 activeEffects'));
  (ability.toggleSpec?.activeEffects || []).forEach((id, index) => { if (!effectIds.has(id)) out.push(issue('error', `toggleSpec.activeEffects[${index}]`, `Effect 引用无效：${id}`, '选择现有 Effect')); });
  if (ability.activationPrecondition?.validationGraph && !graphIds.has(ability.activationPrecondition.validationGraph)) out.push(issue('error', 'activationPrecondition.validationGraph', 'Graph 引用无效', '选择现有 Graph'));
  if (ability.targeting && (ability.targeting.castRangeCm === undefined || !ability.targeting.impactEffect)) out.push(issue('error', 'targeting', 'targeting 必须同时提供 castRangeCm 与 impactEffect', '补全目标字段'));
  if (ability.targeting?.impactEffect && !effectIds.has(ability.targeting.impactEffect)) out.push(issue('error', 'targeting.impactEffect', 'Effect 引用无效', '选择现有 Effect'));
  if (ability.input && !Object.values(ability.input).some(value => value !== undefined && value !== '')) out.push(issue('error', 'input', 'input 至少声明一个覆盖字段', '选择触发、策略或施法模式'));
  return out;
}