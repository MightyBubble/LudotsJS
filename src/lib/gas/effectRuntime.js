/**
 * GAS Effect 生命周期运行时（挂接在 bitECS + aggregator.js 之上）。
 *
 * 支持与 Ludots C# EffectTemplateConfig 对齐的沙盘执行：
 * - Instant / After（durationTicks, periodTicks）/ Infinite
 * - writes[]（AddCurrent / SetCurrent / AddBase / SetBase）
 * - modifiers[]（Snapshot 常量 / Live 幅度图，过期自动移除槽位）
 * - stack（maxStacks 叠层与刷新持续时间）
 * - grantedTags（施加增加标签计数，过期/移除精确回退）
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

const fail = (code, message, field_path, fix) => {
  throw new ContractError(code, message, [issue('error', field_path, message, fix)]);
};

function resolveMagnitudeValue(source, configParams = {}) {
  if (!source || typeof source !== 'object') return 0;
  if (typeof source.const === 'number') return source.const;
  if (typeof source.configKey === 'string') {
    const entry = configParams[source.configKey];
    if (typeof entry === 'number') return entry;
    if (entry && typeof entry.value === 'number') return entry.value;
    fail('GAS.EFFECT.ERR.MissingConfigParam', `找不到配置参数「${source.configKey}」。`, 'configParams', '在效果模板的 configParams 中声明该键');
  }
  return 0;
}

function executeWrites(world, slot, writes, configParams) {
  for (let i = 0; i < writes.length; i++) {
    const w = writes[i];
    const attrId = world.schema.ids.get(w.attribute);
    if (attrId === undefined) fail('GAS.EFFECT.ERR.UnknownAttribute', `效果写入指向未知属性「${w.attribute}」。`, 'writes', '先在属性定义表里声明');
    const val = resolveMagnitudeValue(w.source, configParams);
    if (w.op === 'AddCurrent') addCurrent(world, slot, attrId, val);
    else if (w.op === 'SetCurrent') writeCurrent(world, slot, attrId, val);
    else if (w.op === 'AddBase') addBase(world, slot, attrId, val);
    else if (w.op === 'SetBase') setBase(world, slot, attrId, val);
    else fail('GAS.EFFECT.ERR.UnknownWriteOp', `未知写入算子「${w.op}」。`, 'writes', '使用 AddCurrent / SetCurrent / AddBase / SetBase');
  }
}

export function createEffectRuntime(world) {
  let nextInstanceId = 1;
  const active = new Map();

  function applyGrantedTags(slot, grantedTags, delta) {
    if (!Array.isArray(grantedTags) || grantedTags.length === 0) return;
    for (let i = 0; i < grantedTags.length; i++) {
      const item = grantedTags[i];
      const tagPath = typeof item === 'string' ? item : item?.tag;
      const perStack = typeof item === 'object' && typeof item?.count === 'number' ? item.count : 1;
      const tagId = world.schema.tags.ids.get(tagPath);
      if (tagId === undefined) continue;
      const next = Math.max(0, readTagCount(world, slot, tagId) + delta * perStack);
      setTagCount(world, slot, tagId, next);
    }
  }

  function mountModifiers(slot, template, stackCount) {
    const mounted = [];
    const mods = template.modifiers || [];
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      const attrId = world.schema.ids.get(m.attribute);
      if (attrId === undefined) fail('GAS.EFFECT.ERR.UnknownAttribute', `修饰器指向未知属性「${m.attribute}」。`, 'modifiers', '先声明属性');
      const chIndex = world.schema.channelNames[attrId].indexOf(m.channel);
      if (chIndex < 0) fail('GAS.EFFECT.ERR.UnknownChannel', `属性「${m.attribute}」没有通道「${m.channel}」。`, 'modifiers', '先声明通道');

      let contribSlot;
      if (m.source && typeof m.source.graph === 'string') {
        const program = world.schema.magnitudePrograms.get(m.source.graph);
        if (!program) fail('GAS.EFFECT.ERR.UnknownMagnitudeGraph', `找不到幅度图「${m.source.graph}」。`, 'modifiers', '编译 schema 时通过 magnitudeGraphIds 注册');
        const cfg = Array.isArray(m.config) ? m.config : [];
        if (m.eval === 'Snapshot') {
          // Snapshot：施加时求值一次并固化为常量贡献；返回 FORMULA_SKIP 则本次不挂槽位。
          const views = entityViews(world, slot);
          const ctx = world.ctx;
          ctx.selfBase = views.base;
          ctx.selfCurrent = views.current;
          ctx.tagCounts = views.tags;
          ctx.stackCount = stackCount;
          for (let c = 0; c < 3; c++) world.liveConfig[c] = c < cfg.length ? cfg[c] : 0;
          ctx.config = world.liveConfig;
          const snapVal = program.run(ctx);
          if (snapVal !== FORMULA_SKIP) {
            contribSlot = addContribution(world, slot, attrId, chIndex, snapVal);
            mounted.push({ contribSlot, kind: 'snapshot', baseValue: snapVal });
          }
        } else {
          contribSlot = addContribution(world, slot, attrId, chIndex, { program, stack: stackCount, config: cfg });
          mounted.push({ contribSlot, kind: 'live', program, config: cfg });
        }
      } else {
        const val = resolveMagnitudeValue(m.source, template.configParams);
        contribSlot = addContribution(world, slot, attrId, chIndex, val * stackCount);
        mounted.push({ contribSlot, kind: 'const', baseValue: val });
      }
    }
    return mounted;
  }

  function removeEffect(instanceId) {
    const inst = active.get(instanceId);
    if (!inst) return false;
    for (let i = 0; i < inst.mountedModifiers.length; i++) {
      removeContribution(world, inst.slot, inst.mountedModifiers[i].contribSlot);
    }
    applyGrantedTags(inst.slot, inst.template.grantedTags, -inst.stacks);
    active.delete(instanceId);
    return true;
  }

  function applyEffect(targetEntity, template) {
    const slot = resolveEntitySlot(world, targetEntity);
    const lifetime = template.lifetime ?? 'Instant';
    const writes = template.writes || [];

    if (lifetime === 'Instant') {
      executeWrites(world, slot, writes, template.configParams);
      return null;
    }

    const durationTicks = lifetime === 'After' ? (template.duration?.durationTicks ?? 1) : Infinity;
    const periodTicks = template.duration?.periodTicks ?? 0;

    // 叠层检查：同一目标 + 同模板 ID + 声明了 stack
    if (template.stack && template.id) {
      for (const inst of active.values()) {
        if (inst.slot === slot && inst.template.id === template.id) {
          const maxStacks = template.stack.maxStacks ?? 1;
          const prevStacks = inst.stacks;
          inst.stacks = Math.min(maxStacks, inst.stacks + 1);
          inst.remainingTicks = durationTicks;
          const added = inst.stacks - prevStacks;
          if (added > 0) {
            applyGrantedTags(slot, template.grantedTags, added);
            for (let i = 0; i < inst.mountedModifiers.length; i++) {
              const mm = inst.mountedModifiers[i];
              if (mm.kind === 'live') {
                updateContribution(world, slot, mm.contribSlot, { program: mm.program, stack: inst.stacks, config: mm.config });
              } else if (mm.kind === 'const') {
                updateContribution(world, slot, mm.contribSlot, mm.baseValue * inst.stacks);
              }
            }
          }
          return inst.instanceId;
        }
      }
    }

    const instanceId = nextInstanceId++;
    const mountedModifiers = mountModifiers(slot, template, 1);
    applyGrantedTags(slot, template.grantedTags, 1);
    if (writes.length > 0 && periodTicks <= 0) {
      executeWrites(world, slot, writes, template.configParams);
    }

    active.set(instanceId, {
      instanceId,
      slot,
      template,
      lifetime,
      stacks: 1,
      remainingTicks: durationTicks,
      periodTicks,
      nextPeriodIn: periodTicks > 0 ? periodTicks : Infinity,
      mountedModifiers,
    });
    return instanceId;
  }

  function tickEffects(ticks = 1) {
    const steps = Math.max(1, Math.floor(ticks));
    for (let s = 0; s < steps; s++) {
      const toExpire = [];
      for (const inst of active.values()) {
        if (inst.periodTicks > 0) {
          inst.nextPeriodIn -= 1;
          if (inst.nextPeriodIn <= 0) {
            inst.nextPeriodIn = inst.periodTicks;
            executeWrites(world, inst.slot, inst.template.writes || [], inst.template.configParams);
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
    const filterSlot = targetEntity !== undefined ? resolveEntitySlot(world, targetEntity) : null;
    const result = [];
    for (const inst of active.values()) {
      if (filterSlot !== null && inst.slot !== filterSlot) continue;
      result.push({
        instanceId: inst.instanceId,
        id: inst.template.id,
        slot: inst.slot,
        lifetime: inst.lifetime,
        stacks: inst.stacks,
        remainingTicks: inst.remainingTicks,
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
