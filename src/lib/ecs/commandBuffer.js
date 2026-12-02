/**
 * 延迟结构变更缓冲（对齐 Arch ECS CommandBuffer）。
 * 系统遍历期间只入队，不直接改组件结构；系统末尾调用 playback(ecs) 统一回放。
 */
import { createEntity, destroyEntity, addComponent, removeComponent, isAlive } from './world.js';

const OP_CREATE = 1;
const OP_DESTROY = 2;
const OP_ADD = 3;
const OP_REMOVE = 4;

export function createCommandBuffer() {
  const ops = [];
  return {
    get size() {
      return ops.length;
    },
    create(components = [], onCreated = null) {
      ops.push({ type: OP_CREATE, components, onCreated });
    },
    destroy(entity) {
      ops.push({ type: OP_DESTROY, entity });
    },
    add(entity, component) {
      ops.push({ type: OP_ADD, entity, component });
    },
    remove(entity, component) {
      ops.push({ type: OP_REMOVE, entity, component });
    },
    clear() {
      ops.length = 0;
    },
    playback(ecs) {
      if (ops.length === 0) return;
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op.type === OP_CREATE) {
          const entity = createEntity(ecs, ...op.components);
          if (typeof op.onCreated === 'function') op.onCreated(entity);
        } else if (op.type === OP_DESTROY) {
          destroyEntity(ecs, op.entity);
        } else if (op.type === OP_ADD) {
          if (isAlive(ecs, op.entity)) addComponent(ecs, op.entity, op.component);
        } else if (op.type === OP_REMOVE) {
          if (isAlive(ecs, op.entity)) removeComponent(ecs, op.entity, op.component);
        }
      }
      ops.length = 0;
    },
  };
}
