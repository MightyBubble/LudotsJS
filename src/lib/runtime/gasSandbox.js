/**
 * GAS 沙盘（纯函数，不依赖 React）。
 *
 * 作者给一组输入——底数、标签计数、施加了哪些效果 / 修饰器、推进多少拍——这里从头完整重放一遍：
 *   编译 schema → 建世界 → 写底数 → 写标签 → 按拍施加并推进 → 写 Direct 覆盖值 → 结算
 * 同样的输入永远得到同样的结果；任何一处不合法都在对应的那一行报出来，不替作者补默认。
 * 运行规则来自 effectRuntime.js（对齐 C#），所以这里跑通的行为就是引擎里的行为。
 */
import { compileDefinitions } from '../gas/definitions.js';
import { createWorld, createGasEntity, initBase, readBase, readCurrent, setTagCount, recomputeDirty } from '../gas/aggregator.js';
import { createEffectRuntime, createEffectLifetimeSystem, validateEffectTemplate, effectTemplateTags } from '../gas/effectRuntime.js';
import { createAttributeAggregatorSystem, createEventDispatchSystem } from '../gas/gasSystems.js';
import { createSystemGroup } from '../ecs/pipeline.js';
import { ContractError, issue } from '../gas/errors.js';
import { normalizeAttributeRecord, normalizeModifierRecord, buildSchemaInputsFromRecords, modifierToContract } from './attributeRecordAdapter.js';
import { indexModifierDefinitions, toEffectTemplate, validateContractModifier } from './gasRuntimeExport.js';

const SANDBOX_STACK = Object.freeze({ limit: 0, policy: 'KeepDuration', overflowPolicy: 'RejectNew' });

/** 把作者填的数值并进模板的配置参数：已声明的保留类型只改值，没声明的按 Float 补上。 */
export function mergeConfigParams(declared, overrides) {
  const merged = { ...(declared || {}) };
  for (const [key, value] of Object.entries(overrides || {})) {
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    merged[key] = merged[key] && typeof merged[key] === 'object' ? { ...merged[key], value: number } : { type: 'Float', value: number };
  }
  return merged;
}

/** 一张幅度图里 LoadConfigFloat 读的参数名（画布图或引擎格式图都认）。 */
export function configKeysOfGraph(graphRecord) {
  const raw = graphRecord?.graph_definition ?? graphRecord;
  const def = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!def || !Array.isArray(def.nodes)) return [];
  return [...new Set(def.nodes.filter((node) => node.type === 'LoadConfigFloat' || node.op === 'LoadConfigFloat').map((node) => node.data?.configKey ?? node.configKey).filter(Boolean))];
}

/**
 * 把一条施加意图变成运行时模板。
 *   kind = 'effect'    引用 Effect 记录，经 toEffectTemplate 转换（modifier_refs 展开成 modifiers[]）
 *   kind = 'modifier'  单独挂一条修饰器定义：包成一条无限期、不限层的沙盘效果，times 就是层数
 */
function buildTemplate(row, records, context) {
  const rowIssues = [];
  let template = null;
  if (row.kind === 'effect') {
    const record = (records.effects || []).find((effect) => effect.effect_id === row.id);
    if (!record) rowIssues.push(issue('error', 'id', `找不到效果「${row.id}」`, '选择现有的 Effect'));
    else template = toEffectTemplate(record, context, rowIssues);
  } else {
    const record = context.modifierIndex.get(row.id);
    if (!record) rowIssues.push(issue('error', 'id', `找不到修饰器「${row.id}」`, '选择现有的修饰器定义'));
    else if (!record.is_active) rowIssues.push(issue('error', 'id', `修饰器「${row.id}」已停用`, '先在修饰器定义里启用它'));
    else {
      const configParams = mergeConfigParams({}, row.config);
      const result = modifierToContract(record, 0, 'modifiers');
      if (result.error) rowIssues.push(result.error);
      else if (validateContractModifier(result.modifier, 'modifiers[0]', { definitions: context.definitions, durable: true, configParams }, rowIssues)) {
        template = { id: `Sandbox.Modifier.${row.id}`, lifetime: 'Infinite', stack: SANDBOX_STACK, modifiers: [result.modifier], configParams };
      }
    }
  }
  if (template) {
    template.configParams = mergeConfigParams(template.configParams, row.config);
    rowIssues.push(...validateEffectTemplate(template));
  }
  return { template, issues: rowIssues };
}

/**
 * 跑一遍沙盘。
 *   records  { attributes, dataGraphs, effects, modifierDefinitions }   后端记录，原样传入
 *   inputs   { base: { 属性: 底数 }, tags: { 标签: 计数 }, ticks, applications: [{ key, kind, id, times, atTick, config }] }
 * 返回 { ok, issues, rows, activeEffects, events, applications, schema, elapsedMs }；不合法时 ok 为 false 并带着问题列表。
 */
export function runGasSandbox(records, inputs = {}) {
  const issues = [];
  const attributes = (records.attributes || []).map(normalizeAttributeRecord).filter((a) => a.attribute_id);
  if (!attributes.length) return { ok: false, empty: true, issues, rows: [], activeEffects: [], events: [], applications: [] };

  const built = buildSchemaInputsFromRecords(attributes, records.dataGraphs || []);
  issues.push(...built.issues);
  const modifierIndex = indexModifierDefinitions(records.modifierDefinitions || [], issues);
  const context = { definitions: built.definitions, modifierIndex };

  const applications = (inputs.applications || []).map((row) => ({
    row,
    atTick: Math.max(0, Math.floor(Number(row.atTick) || 0)),
    times: Math.max(1, Math.floor(Number(row.times) || 1)),
    ...buildTemplate(row, records, context),
  }));
  const templates = applications.filter((entry) => entry.template).map((entry) => entry.template);
  const magnitudeGraphIds = [...new Set(templates.flatMap((template) => [
    ...(template.writes || []).map((write) => write.source?.graph),
    ...(template.modifiers || []).map((modifier) => modifier.source?.graph),
  ]).filter((id) => typeof id === 'string'))];
  // 效果授予 / 查询的标签，以及作者直接改了计数的标签，都要有编号。
  const effectUsedTags = new Set(templates.flatMap(effectTemplateTags));
  const tags = [...new Set([...effectUsedTags, ...Object.keys(inputs.tags || {})])];

  let schema = null;
  try {
    schema = compileDefinitions(built.definitions, built.graphs, { magnitudeGraphIds, tags });
  } catch (error) {
    if (!(error instanceof ContractError)) throw error;
    issues.push(...error.issues);
  }
  if (issues.some((item) => item.severity === 'error') || !schema) return { ok: false, issues, rows: [], activeEffects: [], events: [], applications };

  const t0 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
  const world = createWorld(schema, 1);
  const events = [];
  let currentTick = 0;
  const runtime = createEffectRuntime(world);
  const emit = (entity, attrId, oldVal, newVal, eventTag, ruleName) => events.push({ tick: currentTick, attr: schema.names[attrId], oldVal, newVal, eventTag, ruleName });
  const aggregator = createAttributeAggregatorSystem(world);
  const dispatch = createEventDispatchSystem(world, emit);
  const pipeline = createSystemGroup('GAS', [createEffectLifetimeSystem(runtime), aggregator, dispatch]);
  // 施加之后的那次结算不推进拍数，只把脏属性算一遍、把变化派发出去。
  const settle = () => { aggregator.update(); dispatch.update(); };

  const entity = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  for (const attribute of attributes) {
    const index = schema.ids.get(attribute.attribute_id);
    if (index === undefined) continue;
    const value = inputs.base?.[attribute.attribute_id] ?? attribute.default_base_value;
    init[index] = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }
  initBase(world, entity, init);
  for (const [path, raw] of Object.entries(inputs.tags || {})) {
    const count = Math.floor(Number(raw));
    const tagId = schema.tags.ids.get(path);
    if (tagId === undefined || !Number.isFinite(count) || count < 0) continue;
    setTagCount(world, entity, tagId, count);
  }
  settle();

  const total = Math.max(0, Math.floor(Number(inputs.ticks) || 0));
  for (currentTick = 0; currentTick <= total; currentTick++) {
    for (const entry of applications) {
      if (!entry.template || entry.issues.some((item) => item.severity === 'error') || entry.atTick !== currentTick) continue;
      entry.results = [];
      for (let n = 0; n < entry.times; n++) {
        try {
          const result = runtime.applyEffect(entity, entry.template);
          entry.results.push(result === null ? 'instant' : !result.accepted ? 'rejected' : result.expiredOnApply ? 'expired' : 'accepted');
        } catch (error) {
          if (!(error instanceof ContractError)) throw error;
          entry.issues.push(...error.issues);
          break;
        }
      }
    }
    if (currentTick < total) pipeline.step(1);
  }
  settle();

  const rows = attributes.map((attribute) => {
    const index = schema.ids.get(attribute.attribute_id);
    return {
      ...attribute,
      index,
      base: index === undefined ? 0 : readBase(world, entity, index),
      current: index === undefined ? 0 : readCurrent(world, entity, index),
    };
  });
  const elapsed = (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()) - t0;
  return {
    ok: true,
    issues,
    rows,
    activeEffects: runtime.listActiveEffects(entity),
    events,
    applications,
    tagPaths: schema.tags.paths,
    // 公式、幅度图、效果真正读写的标签；只被作者改了计数的不算。
    usedTagPaths: [...new Set([
      ...effectUsedTags,
      ...schema.tagDeps.flatMap((ids) => [...ids].map((id) => schema.tags.paths[id])),
      ...[...schema.magnitudePrograms.values()].flatMap((program) => program.deps.tags.map((id) => schema.tags.paths[id])),
    ])].sort(),
    elapsedMs: elapsed,
  };
}
