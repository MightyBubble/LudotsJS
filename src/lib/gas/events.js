/**
 * 属性事件派发。属性事件只表达状态跃迁，不带因果来源：谁改的在 effect 域的上下文里，不进属性层。
 * 每条变化先按 onChange 发一次，再对该属性的每条规则跑一遍 Validation 图，为真就发对应的事件标签。
 * emit 收到的是六个基本值，不构造对象：emit(实体, 属性编号, 旧值, 新值, 事件标签, 规则名或 null)。
 */
import { entityViews } from './aggregator.js';

export function dispatchEvents(world, emit) {
  const schema = world.schema;
  const ctx = world.ctx;
  for (let i = 0; i < world.changeCount; i++) {
    const e = world.changeEntity[i];
    const attrId = world.changeAttr[i];
    const old = world.changeOld[i];
    const value = world.changeNew[i];
    const spec = schema.events[attrId];
    if (spec.onChange === null && spec.rules.length === 0) continue;
    const views = entityViews(world, e);
    ctx.selfCurrent = views.current;
    ctx.selfBase = views.base;
    ctx.tagCounts = views.tags;
    if (spec.onChange !== null) emit(e, attrId, old, value, spec.onChange, null);
    for (let r = 0; r < spec.rules.length; r++) {
      const rule = spec.rules[r];
      ctx.triggerOld = old;
      ctx.triggerNew = value;
      ctx.config = rule.params;
      if (rule.program.run(ctx)) emit(e, attrId, old, value, rule.eventTag, rule.name);
    }
  }
  world.changeCount = 0;
}
