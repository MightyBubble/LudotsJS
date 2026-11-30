import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resetFold, foldValue, readFold,
  FOLD_SUM, FOLD_PRODUCT, FOLD_INV_PRODUCT, FOLD_MIN, FOLD_MAX, FOLD_COUNT, FOLD_STRIDE,
} from './channelFold.js';
import { strictArithmetic, fastArithmetic, f32 } from './float32.js';

function fold(values, arith = strictArithmetic) {
  const out = new Float32Array(FOLD_STRIDE);
  resetFold(out, 0);
  for (const v of values) foldValue(out, 0, v, arith);
  return {
    sum: readFold(out, 0, FOLD_SUM),
    product: readFold(out, 0, FOLD_PRODUCT),
    invProduct: readFold(out, 0, FOLD_INV_PRODUCT),
    min: readFold(out, 0, FOLD_MIN),
    max: readFold(out, 0, FOLD_MAX),
    count: readFold(out, 0, FOLD_COUNT),
  };
}

test('空集取中性值', () => {
  assert.deepEqual(fold([]), { sum: 0, product: 1, invProduct: 1, min: 0, max: 0, count: 0 });
});

test('单个值六个统计量都等于它自己或恒等', () => {
  assert.deepEqual(fold([5]), { sum: 5, product: 5, invProduct: -4, min: 5, max: 5, count: 1 });
});

test('多个值的折叠', () => {
  const r = fold([2, 3, 4]);
  assert.equal(r.sum, 9);
  assert.equal(r.product, 24);
  assert.equal(r.invProduct, (1 - 2) * (1 - 3) * (1 - 4));
  assert.equal(r.min, 2);
  assert.equal(r.max, 4);
  assert.equal(r.count, 3);
});

test('全负集合的最小值和最大值', () => {
  const r = fold([-5, -1, -3]);
  assert.equal(r.min, -5);
  assert.equal(r.max, -1);
});

test('值为 0 时对 INV_PRODUCT 不产生影响，值为 1 时归零', () => {
  assert.equal(fold([0, 0, 0.5]).invProduct, 0.5);
  assert.equal(fold([1, 0.5]).invProduct, 0);
});

test('折叠结果本身是 float32', () => {
  const r = fold([f32(0.1), f32(0.2)]);
  assert.equal(r.sum, f32(f32(0.1) + f32(0.2)));
});

test('同一批值按不同顺序求和可能差一个最低位', () => {
  const big = 16777216;
  const asc = fold([1, 1, big]).sum;
  const desc = fold([big, 1, 1]).sum;
  assert.notEqual(asc, desc);
});

test('快速模式与严格模式的差异只在中间量的舍入上', () => {
  const values = [f32(1.1), f32(1.7), f32(0.0000001)];
  const strict = fold(values, strictArithmetic).invProduct;
  const fast = fold(values, fastArithmetic).invProduct;
  assert.equal(strict, f32(f32(f32(1 - values[0]) * f32(1 - values[1])) * f32(1 - values[2])));
  assert.ok(Math.abs(fast - strict) <= Math.abs(strict) * 1e-6);
});
