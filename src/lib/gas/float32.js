/**
 * float32 运算。C# 侧属性与图寄存器都是 float（32 位），JS 的 number 是 double。
 * - 严格模式：每个运算后舍入到 float32，与 C# 逐位一致。规格、夹具、测试用这一档。
 * - 快速模式：中间量保持 double，只在写入 Float32Array 时舍入。交互预览用这一档。
 */
import { ContractError, issue } from './errors.js';

export const f32 = Math.fround;

/** 除数为 0 失败关闭：不返回无穷大，也不像旧引擎那样悄悄给 0。要防除零就在图里写 MaxFloat(除数, 下限)。 */
const divide = (a, b) => {
  if (b === 0) {
    throw new ContractError('GAS.FORMULA.ERR.DivideByZero', 'DivFloat 的除数为 0。', [issue('error', 'DivFloat', 'DivFloat 的除数为 0', '在图里用 MaxFloat(除数, 最小值) 给除数兜一个下限，或改成不依赖这个除数的写法')]);
  }
  return Math.fround(a / b);
};

export const strictArithmetic = {
  strict: true,
  add: (a, b) => Math.fround(a + b),
  sub: (a, b) => Math.fround(a - b),
  mul: (a, b) => Math.fround(a * b),
  div: divide,
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  neg: (a) => -a,
  const: (v) => Math.fround(v),
};

export const fastArithmetic = {
  strict: false,
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: divide,
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  neg: (a) => -a,
  const: (v) => Math.fround(v),
};
