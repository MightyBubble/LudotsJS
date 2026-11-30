/**
 * float32 运算。C# 侧属性与图寄存器都是 float（32 位），JS 的 number 是 double。
 * - 严格模式：每个运算后舍入到 float32，与 C# 逐位一致。规格、夹具、测试用这一档。
 * - 快速模式：中间量保持 double，只在写入 Float32Array 时舍入。交互预览用这一档。
 */
export const f32 = Math.fround;

export const strictArithmetic = {
  strict: true,
  add: (a, b) => Math.fround(a + b),
  sub: (a, b) => Math.fround(a - b),
  mul: (a, b) => Math.fround(a * b),
  div: (a, b) => Math.fround(a / b),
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
  div: (a, b) => a / b,
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  neg: (a) => -a,
  const: (v) => Math.fround(v),
};
