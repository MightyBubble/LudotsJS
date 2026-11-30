/**
 * 约束的唯一入口。顺序固定：先 max，后 min，再执行可选的钳制图。
 * 上下限可以是常量，也可以绑到另一个属性的 Current；钳制图拿到 proposed 与 previous，返回最终值。
 */
export function applyConstraints(schema, attrId, proposed, previous, ctx) {
  const spec = schema.constraints[attrId];
  const arith = schema.arithmetic;
  let value = proposed;
  if (spec.hasMax) value = arith.min(value, spec.maxAttr >= 0 ? ctx.selfCurrent[spec.maxAttr] : spec.maxValue);
  if (spec.hasMin) value = arith.max(value, spec.minAttr >= 0 ? ctx.selfCurrent[spec.minAttr] : spec.minValue);
  if (spec.clamp) {
    ctx.proposed = value;
    ctx.previous = previous;
    value = spec.clamp.run(ctx);
  }
  return value;
}
