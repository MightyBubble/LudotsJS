/**
 * GAS ECS 系统封装（对齐 Ludots C# 的 AttributeAggregatorSystem 与事件派发系统）。
 */
import { createSystemGroup } from '../ecs/pipeline.js';
import { recomputeDirty } from './aggregator.js';
import { dispatchEvents } from './events.js';

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

export function createAttributeAggregatorSystem(world, options = {}) {
  const silent = options.silent === true;
  const system = {
    name: 'AttributeAggregatorSystem',
    world,
    lastUpdateElapsedMs: 0,
    lastProcessedEntities: 0,
    update() {
      const beforeEntities = world.stats.recomputedEntities;
      const t0 = nowMs();
      try {
        recomputeDirty(world, silent);
      } finally {
        system.lastUpdateElapsedMs = nowMs() - t0;
        system.lastProcessedEntities = world.stats.recomputedEntities - beforeEntities;
      }
    },
  };
  return system;
}

export function createEventDispatchSystem(world, emit) {
  return {
    name: 'AttributeEventDispatchSystem',
    world,
    lastDispatchedChanges: 0,
    update() {
      const count = world.changeCount;
      dispatchEvents(world, emit);
      this.lastDispatchedChanges = count;
    },
  };
}

/** 构造标准的 GAS 结算管线：AttributeAggregatorSystem -> AttributeEventDispatchSystem。 */
export function createGasPipeline(world, options = {}) {
  const aggregator = createAttributeAggregatorSystem(world, options);
  const systems = [aggregator];
  let events = null;
  if (typeof options.emit === 'function') {
    events = createEventDispatchSystem(world, options.emit);
    systems.push(events);
  }
  const group = createSystemGroup(options.name ?? 'AttributeCalculation', systems);
  group.aggregator = aggregator;
  group.events = events;
  return group;
}
