export const getEffectPath = (value, path) => path.split('.').reduce((current, key) => current?.[key], value);

export function setEffectPath(value, path, next) {
  const keys = path.split('.');
  const root = { ...(value || {}) };
  let current = root;
  keys.forEach((key, index) => {
    if (index === keys.length - 1) {
      // undefined = 删键：引擎要求 =false 必须省略的开关取消勾选时，要真的把键从块里删掉，而不是留一个 undefined 值。
      if (next === undefined) delete current[key];
      else current[key] = next;
    } else current = current[key] = { ...(current[key] || {}) };
  });
  return root;
}