/**
 * Ludots ECS 底座（基于 bitECS 0.4.0）。
 *
 * 与 C# Arch ECS 对齐的概念：
 * - World：管理实体生命周期、组件注册/挂载/查询。
 * - Entity：带代际版本号的句柄（{ id, version }），销毁后槽位复用但 version 递增，旧句柄 isAlive() 返回 false。
 *   内部把 bitECS 的紧凑 id（1..capacity）映射为 0..capacity-1 的槽位下标，供 SoA TypedArray 直接索引。
 *   （不启用 bitECS 内置 withVersioning，避免其用带高位版本号的整数作数组下标导致稀疏退化。）
 */
import {
  createWorld as bitCreateWorld,
  createEntityIndex,
  addEntity as bitAddEntity,
  removeEntity as bitRemoveEntity,
  entityExists as bitEntityExists,
  registerComponent as bitRegisterComponent,
  addComponent as bitAddComponent,
  removeComponent as bitRemoveComponent,
  hasComponent as bitHasComponent,
  query as bitQuery,
  observe as bitObserve,
  onAdd,
  onRemove,
} from 'bitecs';
import { ContractError, issue } from '../gas/errors.js';

export { onAdd, onRemove };

const fail = (code, message, field_path, fix) => {
  throw new ContractError(code, message, [issue('error', field_path, message, fix)]);
};

export function createEcsWorld(capacity) {
  if (!Number.isInteger(capacity) || capacity <= 0) {
    fail('ECS.WORLD.ERR.Capacity', 'ECS 世界容量必须是正整数。', 'capacity', '传入正整数');
  }
  const entityIndex = createEntityIndex();
  const raw = bitCreateWorld(entityIndex);
  return {
    raw,
    entityIndex,
    capacity,
    // 每个槽位（0..capacity-1）的代际版本号；销毁时递增，防止悬空句柄误操作复用后的实体。
    versions: new Uint32Array(capacity),
    aliveCount: 0,
  };
}

export function registerComponent(ecs, component) {
  return bitRegisterComponent(ecs.raw, component);
}

/** 创建实体并可选挂载初始组件，返回 { id, version, slot }。 */
export function createEntity(ecs, ...components) {
  if (ecs.aliveCount >= ecs.capacity) {
    fail('ECS.WORLD.ERR.CapacityExhausted', `ECS 实体数量已达上限（${ecs.capacity}）。`, 'capacity', '建世界时调大 capacity，或先销毁不再使用的实体');
  }
  const eid = bitAddEntity(ecs.raw);
  const slot = eid - 1;
  if (slot < 0 || slot >= ecs.capacity) {
    bitRemoveEntity(ecs.raw, eid);
    fail('ECS.WORLD.ERR.CapacityExhausted', `ECS 实体槽位 ${slot} 超出容量 ${ecs.capacity}。`, 'capacity', '建世界时调大 capacity');
  }
  ecs.aliveCount++;
  for (let i = 0; i < components.length; i++) {
    bitAddComponent(ecs.raw, eid, components[i]);
  }
  return { id: eid, version: ecs.versions[slot], slot };
}

export function isAlive(ecs, entity) {
  if (!entity || typeof entity !== 'object') return false;
  const { id, version, slot } = entity;
  if (!Number.isInteger(slot) || slot < 0 || slot >= ecs.capacity) return false;
  if (ecs.versions[slot] !== version) return false;
  return bitEntityExists(ecs.raw, id);
}

export function destroyEntity(ecs, entity) {
  if (!isAlive(ecs, entity)) return false;
  bitRemoveEntity(ecs.raw, entity.id);
  ecs.versions[entity.slot] = (ecs.versions[entity.slot] + 1) >>> 0;
  ecs.aliveCount--;
  return true;
}

export function addComponent(ecs, entity, component) {
  if (!isAlive(ecs, entity)) {
    fail('ECS.ENTITY.ERR.NotAlive', '不能给已销毁或无效的实体添加组件。', 'entity', '先检查 isAlive(ecs, entity)');
  }
  return bitAddComponent(ecs.raw, entity.id, component);
}

export function removeComponent(ecs, entity, component) {
  if (!isAlive(ecs, entity)) {
    fail('ECS.ENTITY.ERR.NotAlive', '不能从已销毁或无效的实体移除组件。', 'entity', '先检查 isAlive(ecs, entity)');
  }
  bitRemoveComponent(ecs.raw, entity.id, component);
}

export function hasComponent(ecs, entity, component) {
  if (!isAlive(ecs, entity)) return false;
  return bitHasComponent(ecs.raw, entity.id, component);
}

/** 返回匹配组件集合的 bitECS 实体 id 数组（id - 1 即为槽位下标）。 */
export function queryEntities(ecs, components) {
  return bitQuery(ecs.raw, components);
}

export function observe(ecs, hook, callback) {
  return bitObserve(ecs.raw, hook, callback);
}
