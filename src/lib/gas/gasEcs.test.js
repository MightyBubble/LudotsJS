import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import {
  createWorld,
  createGasEntity,
  destroyGasEntity,
  isGasEntityAlive,
  setBase,
  addContribution,
  readCurrent,
  recomputeDirty,
} from './aggregator.js';
import { createGasPipeline } from './gasSystems.js';
import { hasComponent, queryEntities } from '../ecs/world.js';
import { CORE_GRAPHS, STANDARD_STAT_GRAPH_ID, STANDARD_CHANNELS } from '../runtime/coreGraphs.js';

function makeSimpleSchema() {
  const defs = {
    Attack: {
      mode: 'Computed',
      channels: STANDARD_CHANNELS,
      calcGraph: STANDARD_STAT_GRAPH_ID,
      events: { onChange: 'Event.Attr.AttackChanged' },
    },
  };
  return compileDefinitions(defs, CORE_GRAPHS);
}

test('GAS 实体通过 bitECS 管理组件与代际生命周期', () => {
  const schema = makeSimpleSchema();
  const world = createWorld(schema, 4);
  const atk = schema.ids.get('Attack');

  const e1 = createGasEntity(world);
  assert.equal(isGasEntityAlive(world, e1), true);
  assert.equal(hasComponent(world.ecs, e1, world.components.AttributeBuffer), true);
  assert.equal(hasComponent(world.ecs, e1, world.components.ActiveEffectContainer), true);
  assert.equal(hasComponent(world.ecs, e1, world.components.TagCountContainer), true);
  assert.equal(queryEntities(world.ecs, [world.components.AttributeBuffer]).length, 1);

  setBase(world, e1, atk, 100);
  addContribution(world, e1, atk, 0, 25);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e1, atk), 125);

  assert.equal(destroyGasEntity(world, e1), true);
  assert.equal(isGasEntityAlive(world, e1), false);
  assert.throws(() => setBase(world, e1, atk, 50), (err) => err.code === 'GAS.WORLD.ERR.EntityNotAlive');

  // 复用槽位后数据已清空，不残留旧值
  const e2 = createGasEntity(world);
  assert.equal(e2.slot, e1.slot);
  assert.equal(e2.version, e1.version + 1);
  recomputeDirty(world, true);
  assert.equal(readCurrent(world, e2, atk), 0);
});

test('GAS 管线（AttributeAggregatorSystem + EventDispatchSystem）端到端与指标统计', () => {
  const schema = makeSimpleSchema();
  const world = createWorld(schema, 4);
  const atk = schema.ids.get('Attack');
  const events = [];
  const pipeline = createGasPipeline(world, {
    emit: (e, attrId, oldVal, newVal, tag) => events.push({ e, attrId, oldVal, newVal, tag }),
  });

  const e1 = createGasEntity(world);
  setBase(world, e1, atk, 50);
  pipeline.step(16);

  assert.equal(readCurrent(world, e1, atk), 50);
  assert.equal(pipeline.aggregator.lastProcessedEntities, 1);
  assert.ok(pipeline.aggregator.lastUpdateElapsedMs >= 0);
  assert.equal(events.length, 1);
  assert.equal(events[0].tag, 'Event.Attr.AttackChanged');
  assert.equal(events[0].newVal, 50);

  // 零脏实体帧：不重算、不发事件
  events.length = 0;
  pipeline.step(16);
  assert.equal(pipeline.aggregator.lastProcessedEntities, 0);
  assert.equal(events.length, 0);
});

test('AttributeAggregatorSystem 失败回灌合同：抛错实体及后续未处理实体保持脏', () => {
  const schema = makeSimpleSchema();
  const world = createWorld(schema, 4);
  const atk = schema.ids.get('Attack');

  const e0 = createGasEntity(world);
  const e1 = createGasEntity(world);
  setBase(world, e0, atk, 1e38);
  addContribution(world, e0, atk, 0, 3e38); // 1e38 + 3e38 溢出 float32 -> NonFiniteResult
  setBase(world, e1, atk, 42);

  assert.throws(() => recomputeDirty(world), (err) => err.code === 'GAS.ATTR.ERR.NonFiniteResult');
  // 两个实体都应仍在脏队列里（e0 抛错未消费，e1 尚未轮到）
  assert.equal(world.dirtyCount[atk], 2);

  // 修正 e0 的底数，去掉溢出，再结算一次：两者都应正常收敛
  setBase(world, e0, atk, 10);
  // 把 e0 的溢出贡献移除（槽位 0）
  world.contrib.fill(0, e0.slot * world.maxContrib * 4, (e0.slot + 1) * world.maxContrib * 4);
  world.contribUsed[e0.slot] = 0;

  recomputeDirty(world);
  assert.equal(readCurrent(world, e0, atk), 10);
  assert.equal(readCurrent(world, e1, atk), 42);
  assert.equal(world.dirtyCount[atk], 0);
});
