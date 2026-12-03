/**
 * GAS Effect 生命周期运行时（挂在 bitECS + aggregator.js 之上），是 C# EffectProposalProcessingSystem 的可执行规格。
 *
 * 模板结构对齐 C# EffectTemplateConfig：
 * - lifetime：Instant（提交时执行一次 writes）/ After（duration.durationTicks 拍后到期）/ Infinite
 * - duration { durationTicks, periodTicks, clockId }：periodTicks > 0 的效果每个周期拍再执行一次 writes
 * - writes[] { attribute, op, source }：AddCurrent / SetCurrent / AddBase / SetBase
 * - modifiers[] { attribute, channel, eval, source }：持续的通道贡献。Snapshot 施加时求值一次后固定，Live 每次重算都求值
 * - stack { limit, policy, overflowPolicy }：同目标同模板合并成一条实例，limit 为 0 表示不限
 * - grantedTags[] { tag, formula, amount, base }：按叠层数给目标加标签计数，叠层变化时按差值增减，到期 / 移除时精确回退
 * - expireCondition { kind, tag, sense }：条件不再成立的那一拍到期
 * - configParams { 参数名: { type: 'Float' | 'Int' | …, value } }：writes 和幅度图按参数名读数值
 *
 * 施加前先按 C# EffectTemplateLoader 的规则校验模板，不合法直接抛 ContractError，不做任何默认。
 */
import {
  resolveEntitySlot,
  addCurrent,
  writeCurrent,
  addBase,
  setBase,
  addContribution,
  updateContribution,
  removeContribution,
  setTagCount,
  readTagCount,
  entityViews,
} from './aggregator.js';
import { FORMULA_SKIP } from './formulaCompiler.js';
import { ContractError, issue } from './errors.js';

export const EFFECT_LIFETIMES = Object.freeze(['Instant', 'After', 'Infinite']);
export const STACK_POLICIES = Object.freeze(['RefreshDuration', 'AddDuration', 'KeepDuration']);
export const STACK_OVERFLOW_POLICIES = Object.freeze(['RejectNew', 'RemoveOldest']);
export const TAG_FORMULAS = Object.freeze(['Fixed', 'Linear', 'LinearPlusBase']);
export const EXPIRE_KINDS = Object.freeze(['TagPresent', 'TagAbsent']);
export const TAG_SENSES = Object.freeze(['Raw', 'Effective']);
export const GAS_CLOCK_IDS = Object.freeze(['FixedFrame', 'Step', 'EntityLocal']);
export const MODIFIER_EVALS = Object.freeze(['Snapshot', 'Live']);
export const WRITE_OPS = Object.freeze(['AddCurrent', 'SetCurrent', 'AddBase', 'SetBase']);
/** 与 C# GasConstants.EFFECT_GRANTED_TAGS_MAX 相同。 */
export const MAX_GRANTED_TAGS = 8;
/** 标签计数在 C# 里是 ushort，授予量的 amount / base 也落在 [0, 65535]。 */
export const TAG_COUNT_MAX = 65535;

const fail = (code, message, field_path, fix) => {
  throw new ContractError(code, message, [issue('error', field_path, message, fix)]);
};
const isInt = (value) => Number.isInteger(value);
const magnitudeKinds = (source) => ['const', 'configKey', 'graph'].filter((key) => source && key in source);

/** 一条授予标签在给定叠层数下贡献的标签数（C# TagContribution.Compute）。 */
export function tagContribution(grant, stacks) {
  if (grant.formula === 'Fixed') return grant.amount;
  if (grant.formula === 'Linear') return stacks * grant.amount;
  return grant.base + stacks * grant.amount;
}

/** 效果模板用到的标签：授予的和到期条件查的。编译 schema 时经 options.tags 登记，运行期才有编号。 */
export function effectTemplateTags(template) {
  const tags = new Set();
  (template?.grantedTags || []).forEach((grant) => { if (typeof grant?.tag === 'string' && grant.tag) tags.add(grant.tag); });
  if (typeof template?.expireCondition?.tag === 'string' && template.expireCondition.tag) tags.add(template.expireCondition.tag);
  return [...tags];
}

/**
 * 模板级校验，对应 C# EffectTemplateLoader 对 lifetime / duration / stack / grantedTags / expireCondition 的规则。
 * 只查结构；属性、通道、图 id 是否存在由 applyEffect 对着 schema 再查一遍。
 * 编辑器的实时校验也用这一份（requireId 关掉，id 由编辑器自己报）。
 */
export function validateEffectTemplate(template, { requireId = true } = {}) {
  const issues = [];
  if (!template || typeof template !== 'object' || Array.isArray(template)) {
    return [issue('error', 'effect', '效果模板必须是对象', '传入 { id, lifetime, … } 形状的模板')];
  }
  const bad = (field_path, message, fix) => issues.push(issue('error', field_path, message, fix));
  if (requireId && (typeof template.id !== 'string' || !template.id)) bad('id', '效果模板缺少 id', '填上模板 id');
  const lifetime = template.lifetime;
  if (!EFFECT_LIFETIMES.includes(lifetime)) {
    bad('lifetime', `未知的效果生命周期：${lifetime}`, 'Instant、After、Infinite 三选一');
    return issues;
  }
  const durable = lifetime !== 'Instant';

  // ── duration ──
  const duration = template.duration;
  const hasDuration = duration !== undefined && duration !== null;
  if (hasDuration) {
    const { durationTicks, periodTicks, clockId } = duration;
    if (!durable) bad('duration', 'Instant 效果不能带 duration', '删掉 duration');
    if (durable && !isInt(durationTicks)) bad('duration.durationTicks', '必须是整数', '填写拍数');
    if (lifetime === 'After' && !(isInt(durationTicks) && durationTicks > 0)) bad('duration.durationTicks', 'After 效果要求 durationTicks > 0', '填写正整数拍数');
    if (durable && !isInt(periodTicks)) bad('duration.periodTicks', '必须显式写成整数（不周期执行就写 0）', '填写 0 或正整数');
    else if (isInt(periodTicks) && periodTicks < 0) bad('duration.periodTicks', '不能是负数', '填写 0 或正整数');
    if (durable && !GAS_CLOCK_IDS.includes(clockId)) bad('duration.clockId', `未知的时钟「${clockId}」`, `只能是 ${GAS_CLOCK_IDS.join('、')}`);
    if (lifetime === 'Infinite' && durationTicks === 0 && periodTicks === 0 && clockId === 'FixedFrame') {
      bad('duration', 'Infinite 效果不能带全零的默认 duration', '要周期执行就填 periodTicks，否则删掉 duration');
    }
  } else if (lifetime === 'After') {
    bad('duration', 'After 效果必须带 duration', '写成 { durationTicks, periodTicks, clockId }');
  }

  // ── stack ──
  const stack = template.stack;
  if (stack !== undefined && stack !== null) {
    if (!durable) bad('stack', 'Instant 效果不能声明 stack：没有持续期，也就没有叠层', '删掉 stack');
    if (!isInt(stack.limit) || stack.limit < 0) bad('stack.limit', '必须是非负整数（0 表示不限层数）', '填写层数上限，0 表示不限');
    if (!STACK_POLICIES.includes(stack.policy)) bad('stack.policy', `未知的叠层时长策略「${stack.policy}」`, `只能是 ${STACK_POLICIES.join('、')}`);
    if (!STACK_OVERFLOW_POLICIES.includes(stack.overflowPolicy)) bad('stack.overflowPolicy', `未知的溢出策略「${stack.overflowPolicy}」`, `只能是 ${STACK_OVERFLOW_POLICIES.join('、')}，必须显式写`);
  }

  // ── grantedTags ──
  const grants = template.grantedTags || [];
  if (grants.length && !durable) bad('grantedTags', 'Instant 效果不能授予标签：没有持续期，标签挂不住', '改成 After / Infinite，或删掉 grantedTags');
  if (grants.length > MAX_GRANTED_TAGS) bad('grantedTags', `一个效果最多授予 ${MAX_GRANTED_TAGS} 个标签`, '减少 grantedTags');
  grants.forEach((grant, index) => {
    const path = `grantedTags[${index}]`;
    if (!grant || typeof grant.tag !== 'string' || !grant.tag) { bad(`${path}.tag`, '授予标签需要 tag', '填标签路径'); return; }
    if (!TAG_FORMULAS.includes(grant.formula)) {
      bad(`${path}.formula`, grant.formula === 'GraphProgram' ? 'formula = GraphProgram 还不能授权：引擎还没有标签贡献图求值器' : `未知的公式「${grant.formula}」`, `只能是 ${TAG_FORMULAS.join('、')}`);
      return;
    }
    if (!isInt(grant.amount) || grant.amount < 0 || grant.amount > TAG_COUNT_MAX) bad(`${path}.amount`, `amount 必须是 [0, ${TAG_COUNT_MAX}] 的整数`, '填写每层贡献数');
    if (grant.formula === 'LinearPlusBase') {
      if (!isInt(grant.base) || grant.base < 0 || grant.base > TAG_COUNT_MAX) bad(`${path}.base`, 'LinearPlusBase 必须给 base，且是 [0, 65535] 的整数', '填写固定底数');
    } else if (grant.base !== undefined) {
      bad(`${path}.base`, `formula = ${grant.formula} 时不能带 base`, '删掉 base');
    }
    if (grant.graphProgram !== undefined) bad(`${path}.graphProgram`, `formula = ${grant.formula} 时不能带 graphProgram`, '删掉 graphProgram');
  });

  // ── expireCondition ──
  const expire = template.expireCondition;
  if (expire !== undefined && expire !== null) {
    if (!durable) bad('expireCondition', 'Instant 效果不能带 expireCondition：没有持续期可到期', '删掉 expireCondition');
    else {
      if (!EXPIRE_KINDS.includes(expire.kind)) bad('expireCondition.kind', `未知的到期条件「${expire.kind}」`, `只能是 ${EXPIRE_KINDS.join('、')}`);
      if (typeof expire.tag !== 'string' || !expire.tag) bad('expireCondition.tag', '到期条件需要 tag', '填标签路径');
      if (!TAG_SENSES.includes(expire.sense)) bad('expireCondition.sense', `未知的标签判定「${expire.sense}」`, `只能是 ${TAG_SENSES.join('、')}，必须显式写`);
    }
  }

  // ── writes / modifiers 的形状 ──
  (template.writes || []).forEach((write, index) => {
    const path = `writes[${index}]`;
    if (!write || typeof write.attribute !== 'string' || !write.attribute) bad(`${path}.attribute`, '写入需要 attribute', '填目标属性 id');
    if (!WRITE_OPS.includes(write.op)) bad(`${path}.op`, `未知的写入算子「${write.op}」`, `只能是 ${WRITE_OPS.join('、')}`);
    if (magnitudeKinds(write.source).length !== 1) bad(`${path}.source`, '幅度来源必须恰好是 const、configKey、graph 之一', '只保留一种来源');
  });
  const modifiers = template.modifiers || [];
  if (modifiers.length && !durable) bad('modifiers', 'Instant 效果不能挂持续的通道贡献', '即时的改动写进 writes[]；持续贡献改成 After / Infinite');
  modifiers.forEach((modifier, index) => {
    const path = `modifiers[${index}]`;
    if (!modifier || typeof modifier.attribute !== 'string' || !modifier.attribute) bad(`${path}.attribute`, '持续贡献需要 attribute', '填目标属性 id');
    if (!modifier || typeof modifier.channel !== 'string' || !modifier.channel) bad(`${path}.channel`, '持续贡献需要 channel', '填目标属性的通道名');
    if (!modifier || magnitudeKinds(modifier.source).length !== 1) bad(`${path}.source`, '幅度来源必须恰好是 const、configKey、graph 之一', '只保留一种来源');
    else if ('graph' in modifier.source && !MODIFIER_EVALS.includes(modifier.eval)) bad(`${path}.eval`, '图幅度必须声明 eval', 'Snapshot 表示施加时求值一次，Live 表示每次重算都求值');
  });

  // ── configParams ──
  Object.entries(template.configParams || {}).forEach(([key, param]) => {
    const path = `configParams.${key}`;
    if (!param || typeof param !== 'object') bad(path, '配置参数必须是 { type, value } 对象', '补全 type 和 value');
    else {
      if (typeof param.type !== 'string' || !param.type) bad(`${path}.type`, '配置参数缺少 type', '例如 Float / Int / EffectTemplate / Attribute');
      if (param.value === undefined || param.value === null) bad(`${path}.value`, '配置参数缺少 value', '填写取值');
    }
  });
  return issues;
}

/** 读一个数值型配置参数。幅度只认 Float / Int，其它类型取不到数。 */
function readNumberParam(configParams, key, path) {
  const param = configParams?.[key];
  if (!param || typeof param !== 'object') fail('GAS.EFFECT.ERR.MissingConfigParam', `找不到配置参数「${key}」。`, path, '在效果的 configParams 里声明 { type, value }');
  if (param.type !== 'Float' && param.type !== 'Int') fail('GAS.EFFECT.ERR.ConfigParamType', `配置参数「${key}」的类型是 ${param.type}，取不出数值。`, path, 'LoadConfigFloat 只能读 Float 或 Int 类型的参数');
  if (typeof param.value !== 'number' || !Number.isFinite(param.value) || (param.type === 'Int' && !isInt(param.value))) {
    fail('GAS.EFFECT.ERR.ConfigParamValue', `配置参数「${key}」的 value 不是${param.type === 'Int' ? '整数' : '有限数值'}。`, path, '改成正确的数值');
  }
  return param.value;
}

function resolveMagnitudeValue(source, configParams, path) {
  const given = magnitudeKinds(source);
  if (given.length !== 1) fail('GAS.EFFECT.ERR.MagnitudeSource', '幅度来源必须恰好是 const、configKey、graph 之一', path, '只保留一种来源');
  if (given[0] === 'const') {
    if (typeof source.const !== 'number' || !Number.isFinite(source.const)) fail('GAS.EFFECT.ERR.MagnitudeValue', 'const 必须是有限数值', path, '填一个数');
    return source.const;
  }
  return readNumberParam(configParams, source.configKey, path);
}

export function createEffectRuntime(world) {
  let nextInstanceId = 1;
  const active = new Map();

  const tagIdOf = (tag, path) => {
    const id = world.schema.tags.ids.get(tag);
    if (id === undefined) fail('GAS.EFFECT.ERR.UnknownTag', `标签「${tag}」没有登记。`, path, '编译 schema 时通过 options.tags 登记效果用到的标签');
    return id;
  };
  const attributeIdOf = (name, path) => {
    const id = world.schema.ids.get(name);
    if (id === undefined) fail('GAS.EFFECT.ERR.UnknownAttribute', `属性「${name}」没有定义。`, path, '先在属性定义表里声明');
    return id;
  };
  /** 幅度图读的配置参数按它自己的 configKeys 顺序摆好。 */
  const configFor = (program, configParams, path) => program.configKeys.map((key) => readNumberParam(configParams, key, path));
  const runMagnitude = (slot, program, stackCount, config, path) => {
    const views = entityViews(world, slot);
    const ctx = world.ctx;
    ctx.selfBase = views.base;
    ctx.selfCurrent = views.current;
    ctx.tagCounts = views.tags;
    ctx.stackCount = stackCount;
    ctx.config = config;
    const value = program.run(ctx);
    if (typeof value === 'number' && !Number.isFinite(value)) fail('GAS.EFFECT.ERR.MagnitudeValue', '幅度图算出了非有限值', path, '检查图里的除法和取值范围');
    return value;
  };
  const magnitudeProgramOf = (graphId, path) => {
    const program = world.schema.magnitudePrograms.get(graphId);
    if (!program) fail('GAS.EFFECT.ERR.UnknownMagnitudeGraph', `找不到幅度图「${graphId}」。`, path, '编译 schema 时通过 magnitudeGraphIds 登记这张图');
    return program;
  };

  function executeWrites(slot, writes, configParams, stackCount) {
    for (let i = 0; i < writes.length; i++) {
      const write = writes[i];
      const path = `writes[${i}]`;
      const attrId = attributeIdOf(write.attribute, `${path}.attribute`);
      let value;
      if (magnitudeKinds(write.source)[0] === 'graph') {
        const program = magnitudeProgramOf(write.source.graph, `${path}.source.graph`);
        value = runMagnitude(slot, program, stackCount, configFor(program, configParams, path), path);
        if (value === FORMULA_SKIP) continue;
      } else {
        value = resolveMagnitudeValue(write.source, configParams, `${path}.source`);
      }
      if (write.op === 'AddCurrent') addCurrent(world, slot, attrId, value);
      else if (write.op === 'SetCurrent') writeCurrent(world, slot, attrId, value);
      else if (write.op === 'AddBase') addBase(world, slot, attrId, value);
      else if (write.op === 'SetBase') setBase(world, slot, attrId, value);
      else fail('GAS.EFFECT.ERR.UnknownWriteOp', `未知的写入算子「${write.op}」。`, `${path}.op`, `只能是 ${WRITE_OPS.join('、')}`);
    }
  }

  // Effective：自身或任一下级标签（路径以「tag.」开头）有计数。
  const descendantsOf = (tag) => [tag, ...world.schema.tags.paths.filter((path) => path.startsWith(`${tag}.`))];
  const tagPresent = (slot, tagId, sense) => {
    if (sense === 'Raw') return readTagCount(world, slot, tagId) > 0;
    return descendantsOf(world.schema.tags.paths[tagId]).some((path) => readTagCount(world, slot, world.schema.tags.ids.get(path)) > 0);
  };
  const conditionHolds = (inst) => {
    const { kind, tagId, sense } = inst.expire;
    return kind === 'TagPresent' ? tagPresent(inst.slot, tagId, sense) : !tagPresent(inst.slot, tagId, sense);
  };

  const grantedTagIds = (template) => (template.grantedTags || []).map((grant) => ({ grant, tagId: tagIdOf(grant.tag, 'grantedTags') }));

  /** 把若干层贡献的标签数整个加上（sign = 1）或减掉（sign = -1）。 */
  const addGrantedTags = (slot, grants, stacks, sign) => {
    for (const { grant, tagId } of grants) {
      const delta = sign * tagContribution(grant, stacks);
      if (delta !== 0) setTagCount(world, slot, tagId, Math.max(0, Math.min(TAG_COUNT_MAX, readTagCount(world, slot, tagId) + delta)));
    }
  };
  /** 叠层从 from 变到 to：按前后贡献的差值增减。 */
  function shiftGrantedTags(slot, grants, from, to) {
    for (const { grant, tagId } of grants) {
      const delta = tagContribution(grant, to) - tagContribution(grant, from);
      if (delta !== 0) setTagCount(world, slot, tagId, Math.max(0, Math.min(TAG_COUNT_MAX, readTagCount(world, slot, tagId) + delta)));
    }
  }

  /** 挂上持续的通道贡献。常量和配置参数幅度按「每层一份」算，图幅度按 eval 决定快照还是实时。 */
  function mountModifiers(slot, template, stacks) {
    const mounted = [];
    const modifiers = template.modifiers || [];
    for (let i = 0; i < modifiers.length; i++) {
      const modifier = modifiers[i];
      const path = `modifiers[${i}]`;
      const attrId = attributeIdOf(modifier.attribute, `${path}.attribute`);
      const channelIndex = world.schema.channelNames[attrId].indexOf(modifier.channel);
      if (channelIndex < 0) fail('GAS.EFFECT.ERR.UnknownChannel', `属性「${modifier.attribute}」没有通道「${modifier.channel}」。`, `${path}.channel`, '先在属性定义里声明通道');
      const kind = magnitudeKinds(modifier.source)[0];
      if (kind === 'graph') {
        if (!MODIFIER_EVALS.includes(modifier.eval)) fail('GAS.EFFECT.ERR.ModifierEval', '图幅度必须声明 eval', `${path}.eval`, 'Snapshot 表示施加时求值一次，Live 表示每次重算都求值');
        const program = magnitudeProgramOf(modifier.source.graph, `${path}.source.graph`);
        const config = configFor(program, template.configParams, path);
        if (modifier.eval === 'Snapshot') {
          const value = runMagnitude(slot, program, stacks, config, path);
          if (value === FORMULA_SKIP) continue;
          mounted.push({ contribSlot: addContribution(world, slot, attrId, channelIndex, value), kind: 'snapshot' });
        } else {
          mounted.push({ contribSlot: addContribution(world, slot, attrId, channelIndex, { program, stack: stacks, config }), kind: 'live', program, config });
        }
      } else {
        const value = resolveMagnitudeValue(modifier.source, template.configParams, `${path}.source`);
        mounted.push({ contribSlot: addContribution(world, slot, attrId, channelIndex, value * stacks), kind: 'const', value });
      }
    }
    return mounted;
  }

  /** 叠层变化后同步贡献：常量按层数放大，Live 图看到新的层数；Snapshot 是施加时的快照，不动。 */
  function restackModifiers(inst) {
    for (const mounted of inst.mountedModifiers) {
      if (mounted.kind === 'const') updateContribution(world, inst.slot, mounted.contribSlot, mounted.value * inst.stacks);
      else if (mounted.kind === 'live') updateContribution(world, inst.slot, mounted.contribSlot, { program: mounted.program, stack: inst.stacks, config: mounted.config });
    }
  }

  const durationTicksOf = (template) => (template.lifetime === 'After' ? template.duration.durationTicks : Infinity);
  const periodTicksOf = (template) => template.duration?.periodTicks ?? 0;

  /** 再叠一层时持续时间怎么变（C# StackPolicy）。 */
  const applyStackPolicy = (inst, policy, durationTicks) => {
    if (policy === 'RefreshDuration') {
      inst.totalTicks = durationTicks;
      inst.remainingTicks = durationTicks;
    } else if (policy === 'AddDuration') {
      inst.totalTicks += durationTicks;
      inst.remainingTicks += durationTicks;
    }
    // KeepDuration：持续时间不变。
  };

  function removeEffect(instanceId) {
    const inst = active.get(instanceId);
    if (!inst) return false;
    for (const mounted of inst.mountedModifiers) removeContribution(world, inst.slot, mounted.contribSlot);
    addGrantedTags(inst.slot, inst.grants, inst.stacks, -1);
    active.delete(instanceId);
    return true;
  }

  /**
   * 施加效果。Instant 当场执行 writes 并返回 null；
   * 持续效果返回 { instanceId, accepted }：叠层已满且溢出策略是 RejectNew 时 accepted 为 false，这次施加什么都不改。
   */
  function applyEffect(targetEntity, template) {
    const problems = validateEffectTemplate(template);
    if (problems.length) throw new ContractError('GAS.EFFECT.ERR.InvalidTemplate', `效果模板「${template?.id}」不合法，共 ${problems.length} 处问题。`, problems);
    const slot = resolveEntitySlot(world, targetEntity);
    const writes = template.writes || [];
    if (template.lifetime === 'Instant') {
      executeWrites(slot, writes, template.configParams, 1);
      return null;
    }
    const durationTicks = durationTicksOf(template);
    const periodTicks = periodTicksOf(template);

    if (template.stack) {
      for (const inst of active.values()) {
        if (inst.slot !== slot || inst.template.id !== template.id) continue;
        const full = template.stack.limit > 0 && inst.stacks >= template.stack.limit;
        if (full && template.stack.overflowPolicy === 'RejectNew') return { instanceId: inst.instanceId, accepted: false };
        const previous = inst.stacks;
        // RemoveOldest：换掉最旧的一层，层数不变。
        inst.stacks = full ? previous : previous + 1;
        applyStackPolicy(inst, template.stack.policy, durationTicks);
        shiftGrantedTags(slot, inst.grants, previous, inst.stacks);
        restackModifiers(inst);
        return { instanceId: inst.instanceId, accepted: true };
      }
    }

    const instanceId = nextInstanceId++;
    const grants = grantedTagIds(template);
    const mountedModifiers = mountModifiers(slot, template, 1);
    addGrantedTags(slot, grants, 1, 1);
    if (writes.length && periodTicks <= 0) executeWrites(slot, writes, template.configParams, 1);
    const expire = template.expireCondition
      ? { kind: template.expireCondition.kind, tagId: tagIdOf(template.expireCondition.tag, 'expireCondition.tag'), sense: template.expireCondition.sense }
      : null;
    active.set(instanceId, {
      instanceId, slot, template, lifetime: template.lifetime, stacks: 1,
      totalTicks: durationTicks, remainingTicks: durationTicks,
      periodTicks, nextPeriodIn: periodTicks > 0 ? periodTicks : Infinity,
      mountedModifiers, grants, expire,
    });
    return { instanceId, accepted: true };
  }

  function tickEffects(ticks = 1) {
    const steps = Math.max(1, Math.floor(ticks));
    for (let step = 0; step < steps; step++) {
      const toExpire = [];
      for (const inst of active.values()) {
        // 到期条件先于计时：条件不成立的那一拍直接到期。
        if (inst.expire && !conditionHolds(inst)) { toExpire.push(inst.instanceId); continue; }
        if (inst.periodTicks > 0) {
          inst.nextPeriodIn -= 1;
          if (inst.nextPeriodIn <= 0) {
            inst.nextPeriodIn = inst.periodTicks;
            executeWrites(inst.slot, inst.template.writes || [], inst.template.configParams, inst.stacks);
          }
        }
        if (inst.lifetime === 'After') {
          inst.remainingTicks -= 1;
          if (inst.remainingTicks <= 0) toExpire.push(inst.instanceId);
        }
      }
      for (let i = 0; i < toExpire.length; i++) removeEffect(toExpire[i]);
    }
  }

  function listActiveEffects(targetEntity) {
    const filterSlot = targetEntity !== undefined && targetEntity !== null ? resolveEntitySlot(world, targetEntity) : null;
    const result = [];
    for (const inst of active.values()) {
      if (filterSlot !== null && inst.slot !== filterSlot) continue;
      result.push({
        instanceId: inst.instanceId,
        id: inst.template.id,
        slot: inst.slot,
        lifetime: inst.lifetime,
        stacks: inst.stacks,
        totalTicks: inst.totalTicks,
        remainingTicks: inst.remainingTicks,
        periodTicks: inst.periodTicks,
        nextPeriodIn: inst.nextPeriodIn,
        grantedTags: inst.grants.map(({ grant }) => grant.tag),
      });
    }
    return result;
  }

  return { applyEffect, removeEffect, tickEffects, listActiveEffects };
}

/** 封装为标准 ECS System，可接入 createSystemGroup(EffectLifetime -> AttributeAggregator -> EventDispatch)。 */
export function createEffectLifetimeSystem(effectRuntime) {
  return {
    name: 'EffectLifetimeSystem',
    update(dt = 1) {
      effectRuntime.tickEffects(dt > 0 ? dt : 1);
    },
  };
}
