import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEcsWorld,
  registerComponent,
  createEntity,
  destroyEntity,
  isAlive,
  addComponent,
  removeComponent,
  hasComponent,
  queryEntities,
  createCommandBuffer,
  createSystemGroup,
} from './index.js';

test('ECS 实体生命周期与代际防悬空', () => {
  const ecs = createEcsWorld(4);
  const CompA = { name: 'CompA' };
  registerComponent(ecs, CompA);

  const e1 = createEntity(ecs, CompA);
  const e2 = createEntity(ecs, CompA);
  assert.equal(e1.slot, 0);
  assert.equal(e2.slot, 1);
  assert.equal(isAlive(ecs, e1), true);
  assert.equal(hasComponent(ecs, e1, CompA), true);
  assert.equal(queryEntities(ecs, [CompA]).length, 2);

  assert.equal(destroyEntity(ecs, e1), true);
  assert.equal(isAlive(ecs, e1), false);
  assert.equal(hasComponent(ecs, e1, CompA), false);
  assert.equal(destroyEntity(ecs, e1), false);

  // 槽位复用后 version 递增，旧句柄仍判定死亡
  const e3 = createEntity(ecs, CompA);
  assert.equal(e3.slot, e1.slot);
  assert.equal(e3.version, e1.version + 1);
  assert.equal(isAlive(ecs, e3), true);
  assert.equal(isAlive(ecs, e1), false);
  assert.throws(() => addComponent(ecs, e1, CompA), (err) => err.code === 'ECS.ENTITY.ERR.NotAlive');
});

test('ECS 容量耗尽失败关闭', () => {
  const ecs = createEcsWorld(2);
  createEntity(ecs);
  createEntity(ecs);
  assert.throws(() => createEntity(ecs), (err) => err.code === 'ECS.WORLD.ERR.CapacityExhausted');
});

test('CommandBuffer 延迟结构变更并在 playback 统一生效', () => {
  const ecs = createEcsWorld(8);
  const CompA = { name: 'CompA' };
  const CompB = { name: 'CompB' };
  registerComponent(ecs, CompA);
  registerComponent(ecs, CompB);

  const cb = createCommandBuffer();
  let created = null;
  cb.create([CompA], (e) => { created = e; });
  assert.equal(cb.size, 1);
  assert.equal(created, null);

  cb.playback(ecs);
  assert.equal(cb.size, 0);
  assert.ok(created && isAlive(ecs, created));
  assert.equal(hasComponent(ecs, created, CompA), true);

  cb.add(created, CompB);
  cb.remove(created, CompA);
  assert.equal(hasComponent(ecs, created, CompB), false);
  cb.playback(ecs);
  assert.equal(hasComponent(ecs, created, CompB), true);
  assert.equal(hasComponent(ecs, created, CompA), false);

  cb.destroy(created);
  cb.playback(ecs);
  assert.equal(isAlive(ecs, created), false);
});

test('SystemGroup 按 Arch Group<T> 阶段顺序执行', () => {
  const trace = [];
  const makeSys = (name) => ({
    initialize: () => trace.push(`${name}:init`),
    beforeUpdate: (dt) => trace.push(`${name}:before:${dt}`),
    update: (dt) => trace.push(`${name}:update:${dt}`),
    afterUpdate: (dt) => trace.push(`${name}:after:${dt}`),
    dispose: () => trace.push(`${name}:dispose`),
  });

  const group = createSystemGroup('TestGroup', [makeSys('S1'), makeSys('S2')]);
  group.step(16);
  assert.deepEqual(trace, [
    'S1:init', 'S2:init',
    'S1:before:16', 'S2:before:16',
    'S1:update:16', 'S2:update:16',
    'S1:after:16', 'S2:after:16',
  ]);

  trace.length = 0;
  group.step(16);
  // initialize 只跑一次
  assert.deepEqual(trace, [
    'S1:before:16', 'S2:before:16',
    'S1:update:16', 'S2:update:16',
    'S1:after:16', 'S2:after:16',
  ]);

  trace.length = 0;
  group.dispose();
  assert.deepEqual(trace, ['S2:dispose', 'S1:dispose']);
});
