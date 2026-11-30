import test from 'node:test';
import assert from 'node:assert/strict';
import { strictArithmetic, fastArithmetic, f32 } from './float32.js';

test('严格模式每个运算后舍入到 float32', () => {
  const a = f32(0.1);
  const b = f32(0.2);
  assert.equal(strictArithmetic.add(a, b), f32(a + b));
  assert.notEqual(strictArithmetic.add(a, b), a + b);
  assert.equal(strictArithmetic.mul(f32(1.1), f32(1.1)), f32(1.1 * 1.1));
  assert.equal(strictArithmetic.div(1, f32(3)), f32(1 / 3));
});

test('严格模式保留 float32 的加法不结合性', () => {
  // 2^24 + 1 在 float32 下舍回 2^24，所以先把大数和小数相加会丢掉小数。
  const big = 16777216;
  const left = strictArithmetic.add(strictArithmetic.add(big, 1), -big);
  const right = strictArithmetic.add(big, strictArithmetic.add(1, -big));
  assert.equal(left, 0);
  assert.equal(right, 1);
});

test('快速模式中间量保持 double，写入 Float32Array 才舍入', () => {
  assert.equal(fastArithmetic.add(16777216, 1), 16777217);
  const stored = new Float32Array(1);
  stored[0] = fastArithmetic.add(16777216, 1);
  assert.equal(stored[0], 16777216);
  assert.equal(strictArithmetic.add(16777216, 1), 16777216);
});

test('min / max / abs / neg 在两档下一致且无需舍入', () => {
  const samples = [[1.5, 2.5], [-3, -1], [0, -0]];
  for (const [a, b] of samples) {
    assert.equal(strictArithmetic.min(a, b), fastArithmetic.min(a, b));
    assert.equal(strictArithmetic.max(a, b), fastArithmetic.max(a, b));
    assert.equal(strictArithmetic.abs(a), fastArithmetic.abs(a));
    assert.equal(strictArithmetic.neg(a), fastArithmetic.neg(a));
  }
  assert.equal(strictArithmetic.min(f32(1.5), f32(2.5)), f32(1.5));
  assert.equal(strictArithmetic.max(-0, 0), 0);
});

test('常数在两档下都舍入到 float32', () => {
  assert.equal(strictArithmetic.const(0.1), f32(0.1));
  assert.equal(fastArithmetic.const(0.1), f32(0.1));
});
