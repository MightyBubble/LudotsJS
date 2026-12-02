/**
 * GAS ECS 组件定义（SoA TypedArray 存储，直接作为 bitECS 组件注册）。
 *
 * 与 Ludots C# 的组件边界一一对应：
 * - AttributeBuffer：Base / Current / Variant
 * - ActiveEffectContainer：通道贡献槽位（contrib / contribMeta / contribUsed）
 * - TagCountContainer：标签计数（tagCounts）
 * - AttributeDirtyQueue：非结构化脏队列（对应 C# AttributeAggregateDirtyRegistry）
 */

export function createAttributeBufferComponent(capacity, attrCount) {
  return {
    name: 'AttributeBuffer',
    base: new Float32Array(capacity * attrCount),
    current: new Float32Array(capacity * attrCount),
    variant: new Uint8Array(capacity * attrCount),
  };
}

export function createActiveEffectContainerComponent(capacity, maxContrib, stride = 4) {
  return {
    name: 'ActiveEffectContainer',
    contrib: new Float32Array(capacity * maxContrib * stride),
    contribMeta: new Float32Array(capacity * maxContrib * stride),
    contribUsed: new Uint8Array(capacity),
  };
}

export function createTagCountContainerComponent(capacity, tagCount) {
  return {
    name: 'TagCountContainer',
    tagCounts: new Uint16Array(capacity * tagCount),
  };
}

export function createAttributeDirtyQueue(capacity, attrCount) {
  return {
    // 每个属性一张待重算实体表，按属性分段；最后多出的一段留给单实体重算。
    dirtyList: new Int32Array((attrCount + 1) * capacity),
    dirtyCount: new Int32Array(attrCount),
    dirtyQueued: new Uint8Array(attrCount * capacity),
  };
}
