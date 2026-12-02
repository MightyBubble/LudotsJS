import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import { createWorld, createGasEntity, initBase, readCurrent, readTagCount } from './aggregator.js';
import { createEffectRuntime, createEffectLifetimeSystem } from './effectRuntime.js';
import { createAttributeAggregatorSystem, createEventDispatchSystem } from './gasSystems.js';
import { createSystemGroup } from '../ecs/pipeline.js';
import { CORE_GRAPHS, STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID, UNDYING_CLAMP_GRAPH_ID } from '../runtime/coreGraphs.js';

function makeTestWorld() {
  const defs = {
    Attack: {
      mode: 'Computed',
      channels: STANDARD_CHANNELS,
      calcGraph: STANDARD_STAT_GRAPH_ID,
    },
    MaxHealth: {
      mode: 'Computed',
      channels: STANDARD_CHANNELS,
      calcGraph: STANDARD_STAT_GRAPH_ID,
    },
    Health: {
      mode: 'Direct',
      constraints: {
        min: { const: 0 },
        max: { attribute: 'MaxHealth' },
        clampGraph: UNDYING_CLAMP_GRAPH_ID,
      },
      events: { onChange: 'Event.Attr.HealthChanged' },
    },
  };
  const schema = compileDefinitions(defs, CORE_GRAPHS);
  const world = createWorld(schema, 4);
  return { schema, world };
}

test('EffectRuntime：Instant 写入、After 持续 Buff 叠层与到期自动卸载', () => {
  const { schema, world } = makeTestWorld();
  const atk = schema.ids.get('Attack');
  const hp = schema.ids.get('Health');
  const maxHp = schema.ids.get('MaxHealth');
  const runtime = createEffectRuntime(world);
  const events = [];
  const pipeline = createSystemGroup('GAS', [
    createEffectLifetimeSystem(runtime),
    createAttributeAggregatorSystem(world),
    createEventDispatchSystem(world, (...args) => events.push(args)),
  ]);

  const hero = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  init[atk] = 100;
  init[maxHp] = 200;
  init[hp] = 200;
  initBase(world, hero, init);
  pipeline.step(0);

  // Instant 伤害
  runtime.applyEffect(hero, {
    id: 'Effect.Hit',
    lifetime: 'Instant',
    writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -30 } }],
  });
  assert.equal(readCurrent(world, hero, hp), 170);

  // After 持续 Buff（持续 3 tick，支持 3 层叠层）
  const buff = {
    id: 'Effect.Fury',
    lifetime: 'After',
    duration: { durationTicks: 3 },
    stack: { maxStacks: 3 },
    modifiers: [{ attribute: 'Attack', channel: 'flat', source: { const: 20 } }],
  };
  runtime.applyEffect(hero, buff);
  runtime.applyEffect(hero, buff);
  pipeline.step(1); // 剩 2 tick
  assert.equal(readCurrent(world, hero, atk), 140);
  assert.equal(runtime.listActiveEffects(hero)[0].stacks, 2);

  // 再走 2 tick 到期卸载
  pipeline.step(1);
  pipeline.step(1);
  assert.equal(runtime.listActiveEffects(hero).length, 0);
  assert.equal(readCurrent(world, hero, atk), 100);
});

test('EffectRuntime：周期扣血 + GrantedTags（不死标签保底 1 血，到期后回退）', () => {
  const { schema, world } = makeTestWorld();
  const hp = schema.ids.get('Health');
  const maxHp = schema.ids.get('MaxHealth');
  const undyingTagId = schema.tags.ids.get('Status.Undying');
  const runtime = createEffectRuntime(world);
  const pipeline = createSystemGroup('GAS', [
    createEffectLifetimeSystem(runtime),
    createAttributeAggregatorSystem(world),
  ]);

  const hero = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  init[maxHp] = 100;
  init[hp] = 50;
  initBase(world, hero, init);
  pipeline.step(0);

  // 挂 2 tick 不死标签
  runtime.applyEffect(hero, {
    id: 'Effect.Undying',
    lifetime: 'After',
    duration: { durationTicks: 2 },
    grantedTags: ['Status.Undying'],
  });
  assert.equal(readTagCount(world, hero, undyingTagId), 1);

  // 挂每 1 tick 扣 60 血的持续流血（持续 3 tick）
  runtime.applyEffect(hero, {
    id: 'Effect.Bleed',
    lifetime: 'After',
    duration: { durationTicks: 3, periodTicks: 1 },
    writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -60 } }],
  });

  // tick 1：带不死标签，保底 1 血
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1);

  // tick 2：仍带不死标签，之后不死标签到期移除
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1);
  assert.equal(readTagCount(world, hero, undyingTagId), 0);

  // tick 3：不死标签已消失，流血把血扣到 0
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 0);
});

test('EffectRuntime：图幅度 Snapshot（施加时快照）与 Live（动态追踪）语义区分', () => {
  const graphs = {
    ...CORE_GRAPHS,
    'Mod.Graph.FromMaxHp': {
      id: 'Mod.Graph.FromMaxHp',
      kind: 'Formula',
      nodes: [
        { id: 'hp', op: 'LoadSelfAttribute', attribute: 'MaxHealth' },
        { id: 'k', op: 'ConstFloat', floatValue: 0.1 },
        { id: 'mul', op: 'MulFloat' },
      ],
      valueEdges: [
        { from: 'hp', to: 'mul', toPort: 'a' },
        { from: 'k', to: 'mul', toPort: 'b' },
      ],
    },
  };
  const defs = {
    MaxHealth: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
    Attack: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
  };
  const schema = compileDefinitions(defs, graphs, { magnitudeGraphIds: ['Mod.Graph.FromMaxHp'] });
  const world = createWorld(schema, 4);
  const maxHp = schema.ids.get('MaxHealth');
  const atk = schema.ids.get('Attack');
  const runtime = createEffectRuntime(world);
  const pipeline = createSystemGroup('GAS', [
    createEffectLifetimeSystem(runtime),
    createAttributeAggregatorSystem(world),
  ]);

  const hero = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  init[maxHp] = 100;
  init[atk] = 50;
  initBase(world, hero, init);
  pipeline.step(0);

  runtime.applyEffect(hero, {
    id: 'Effect.SnapBuff',
    lifetime: 'Infinite',
    modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Snapshot', source: { graph: 'Mod.Graph.FromMaxHp' } }],
  });
  runtime.applyEffect(hero, {
    id: 'Effect.LiveBuff',
    lifetime: 'Infinite',
    modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Live', source: { graph: 'Mod.Graph.FromMaxHp' } }],
  });
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 70);

  runtime.applyEffect(hero, {
    id: 'Effect.MaxHpUp',
    lifetime: 'Infinite',
    modifiers: [{ attribute: 'MaxHealth', channel: 'flat', source: { const: 100 } }],
  });
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, maxHp), 200);
  assert.equal(readCurrent(world, hero, atk), 80);
});
