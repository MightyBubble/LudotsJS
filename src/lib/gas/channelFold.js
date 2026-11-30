/**
 * 通道折叠。一个通道收到的全部贡献值，单遍折成六个统计量，由公式图选择读哪个。
 *
 * 折叠结果放在 Float32Array 里，每个通道占 FOLD_STRIDE 个槽：
 *   [SUM, PRODUCT, INV_PRODUCT, MIN, MAX, COUNT]
 * MIN / MAX 内部初值是 ±Infinity，保证全负或全正的集合也正确；空集读出 0f，调用方用 COUNT 区分。
 */
export const FOLD_SUM = 0;
export const FOLD_PRODUCT = 1;
export const FOLD_INV_PRODUCT = 2;
export const FOLD_MIN = 3;
export const FOLD_MAX = 4;
export const FOLD_COUNT = 5;
export const FOLD_STRIDE = 6;

export function resetFold(out, offset) {
  out[offset + FOLD_SUM] = 0;
  out[offset + FOLD_PRODUCT] = 1;
  out[offset + FOLD_INV_PRODUCT] = 1;
  out[offset + FOLD_MIN] = Infinity;
  out[offset + FOLD_MAX] = -Infinity;
  out[offset + FOLD_COUNT] = 0;
}

/** 按贡献在效果容器里的顺序逐个喂入；求和顺序会随喂入顺序变化，这是浮点加法的固有性质。 */
export function foldValue(out, offset, value, arith) {
  const sum = offset + FOLD_SUM;
  out[sum] = arith.add(out[sum], value);
  const product = offset + FOLD_PRODUCT;
  out[product] = arith.mul(out[product], value);
  const invProduct = offset + FOLD_INV_PRODUCT;
  out[invProduct] = arith.mul(out[invProduct], arith.sub(1, value));
  if (value < out[offset + FOLD_MIN]) out[offset + FOLD_MIN] = value;
  if (value > out[offset + FOLD_MAX]) out[offset + FOLD_MAX] = value;
  out[offset + FOLD_COUNT] += 1;
}

/** 读某个统计量。MIN / MAX 在空集时返回 0f。 */
export function readFold(out, offset, statistic) {
  if (statistic === FOLD_MIN || statistic === FOLD_MAX) {
    return out[offset + FOLD_COUNT] === 0 ? 0 : out[offset + statistic];
  }
  return out[offset + statistic];
}
