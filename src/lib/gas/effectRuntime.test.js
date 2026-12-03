import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import { createWorld, createGasEntity, initBase, readCurrent, readTagCount, setTagCount, setBase } from './aggregator.js';
import { createEffectRuntime, createEffectLifetimeSystem, validateEffectTemplate, tagContribution } from './effectRuntime.js';
import { ContractError } from './errors.js';
import { createAttributeAggregatorSystem, createEventDispatchSystem } from './gasSystems.js';
import { createSystemGroup } from '../ecs/pipeline.js';
import { CORE_GRAPHS, STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID, UNDYING_CLAMP_GRAPH_ID } from '../runtime/coreGraphs.js';
import { strictArithmetic, fastArithmetic } from './float32.js';

const messages = (issues) => issues.map((item) => `${item.field_path}: ${item.message}`).join('\n');
/** 跑一个应该失败关闭的调用，返回它抛出的 ContractError。 */
const failure = (fn) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ContractError) return error;
    throw error;
  }
  throw new Error('期望这里失败关闭，却没有抛错');
};

const DURATION = { durationTicks: 3, periodTicks: 0, clockId: 'FixedFrame' };

function makeTestWorld() {
  const defs = {
    Attack: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
    MaxHealth: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
    Health: {
      mode: 'Direct',
      constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' }, clampGraph: UNDYING_CLAMP_GRAPH_ID },
      events: { onChange: 'Event.Attr.HealthChanged' },
    },
  };
  const schema = compileDefinitions(defs, CORE_GRAPHS);
  const world = createWorld(schema, 4);
  return { schema, world };
}

function makeHero(schema, world, pipeline, values) {
  const hero = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  for (const [name, value] of Object.entries(values)) init[schema.ids.get(name)] = value;
  initBase(world, hero, init);
  pipeline.step(0);
  return hero;
}

test('模板校验对齐 C# loader：duration、stack、grantedTags、expireCondition 的必填项和互斥项', () => {
  const ok = { id: 'E', lifetime: 'After', duration: DURATION, stack: { limit: 4, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, grantedTags: [{ tag: 'Status.Slow', formula: 'LinearPlusBase', amount: 2, base: 1 }], expireCondition: { kind: 'TagPresent', tag: 'Status.Stun', sense: 'Effective' }, configParams: { ratio: { type: 'Float', value: 0.5 }, level: { type: 'Int', value: 3 }, target: { type: 'Attribute', value: 'Physics.ForceRequestX' }, source: { type: 'LifecycleAttributeValueSource', value: 'Base' } } };
  assert.deepEqual(validateEffectTemplate(ok), []);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'After' })), /duration: After 效果必须带 duration/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'After', duration: { durationTicks: 3 } })), /duration\.periodTicks: .*必须显式写成整数[\s\S]*duration\.clockId: 未知的时钟/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'After', duration: { ...DURATION, durationTicks: 0 } })), /duration\.durationTicks: After 效果要求/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Instant', duration: DURATION })), /duration: Instant 效果不能带 duration/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', duration: { durationTicks: 0, periodTicks: 0, clockId: 'FixedFrame' } })), /Infinite 效果不能带全零的默认 duration/);
  assert.deepEqual(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', duration: { durationTicks: 0, periodTicks: 2, clockId: 'Step' } }), []);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', stack: { limit: -1, policy: 'Keep', overflowPolicy: '' } })), /stack\.limit: 必须是非负整数[\s\S]*stack\.policy: 未知的叠层时长策略[\s\S]*stack\.overflowPolicy: 未知的溢出策略/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Instant', writes: [], stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' } })), /stack: Instant 效果不能声明 stack/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', grantedTags: [{ tag: 'A', formula: 'Linear' }, { tag: 'B', formula: 'Fixed', amount: 1, base: 1 }, { tag: 'C', formula: 'GraphProgram' }, { tag: 'D', formula: 'LinearPlusBase', amount: 1 }] })), /grantedTags\[0\]\.amount[\s\S]*grantedTags\[1\]\.base: formula = Fixed 时不能带 base[\s\S]*grantedTags\[2\]\.formula: formula = GraphProgram 禁止配置[\s\S]*grantedTags\[3\]\.base: LinearPlusBase 必须给 base/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Instant', grantedTags: [{ tag: 'A', formula: 'Fixed', amount: 1 }] })), /grantedTags: Instant 效果不能授予标签/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', expireCondition: { kind: 'TagGone', tag: 'A' } })), /expireCondition\.kind: 未知的到期条件[\s\S]*expireCondition\.sense: 未知的标签判定/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', configParams: { ratio: { type: 'Float' } } })), /configParams\.ratio\.value: 配置参数缺少 value/);
  assert.equal(tagContribution({ formula: 'Fixed', amount: 2 }, 5), 2);
  assert.equal(tagContribution({ formula: 'Linear', amount: 2 }, 5), 10);
  assert.equal(tagContribution({ formula: 'LinearPlusBase', amount: 2, base: 1 }, 5), 11);
  // 按层数给标签：层数必须有上限，满层时不能顶到 ushort 上限；同一标签不能授予两次
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', grantedTags: [{ tag: 'A', formula: 'Linear', amount: 1 }] })), /grantedTags\[0\]\.formula: 按层数给标签（Linear）的效果必须声明 stack\.limit/);
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', stack: { limit: 40000, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, grantedTags: [{ tag: 'A', formula: 'Linear', amount: 2 }, { tag: 'A', formula: 'Linear', amount: 3 }] })), /grantedTags\[0\]\.amount: 满层（40000 层）[\s\S]*grantedTags\[1\]\.tag: [^\n]*被授予了两次/);
  // Infinite 没有时长：durationTicks 只能是 0，叠层时长策略只能是 KeepDuration
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', duration: { durationTicks: 5, periodTicks: 0, clockId: 'FixedFrame' }, stack: { limit: 2, policy: 'RefreshDuration', overflowPolicy: 'RejectNew' } })), /duration\.durationTicks: [^\n]*只能是 0[\s\S]*stack\.policy: [^\n]*只能是 KeepDuration/);
  // 常量和配置参数幅度不会变：eval 只能是 Snapshot
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Infinite', modifiers: [{ attribute: 'A', channel: 'flat', eval: 'Live', source: { const: 1 } }] })), /modifiers\[0\]\.eval: [^\n]*只能是 Snapshot/);
  // 配置参数的 value 按类型查形状
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Instant', configParams: { a: { type: 'Int', value: 1.5 }, b: { type: 'LifecycleAttributeValueSource', value: 'Max' }, c: { type: 'Double', value: 1 }, d: { type: 'EffectTemplate', value: '' } } })), /configParams\.a\.value: Int 参数的 value 必须是整数[\s\S]*configParams\.b\.value: [^\n]*只能是 Base 或 Current[\s\S]*configParams\.c\.type: 未知的配置参数类型[\s\S]*configParams\.d\.value: [^\n]*必须是效果模板 id/);
});

test('EffectRuntime：Instant 写入、After 持续 Buff 叠层与到期自动卸载', () => {
  const { schema, world } = makeTestWorld();
  const atk = schema.ids.get('Attack');
  const hp = schema.ids.get('Health');
  const runtime = createEffectRuntime(world);
  const events = [];
  const pipeline = createSystemGroup('GAS', [
    createEffectLifetimeSystem(runtime),
    createAttributeAggregatorSystem(world),
    createEventDispatchSystem(world, (...args) => events.push(args)),
  ]);
  const hero = makeHero(schema, world, pipeline, { Attack: 100, MaxHealth: 200, Health: 200 });

  // Instant 伤害
  assert.equal(runtime.applyEffect(hero, { id: 'Effect.Hit', lifetime: 'Instant', writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -30 } }] }), null);
  assert.equal(readCurrent(world, hero, hp), 170);

  // Instant 效果不能挂持续的通道贡献；配置参数没声明就取不到数
  assert.match(messages(failure(() => runtime.applyEffect(hero, { id: 'Effect.Bad', lifetime: 'Instant', modifiers: [{ attribute: 'Attack', channel: 'flat', source: { const: 1 } }] })).issues), /modifiers: Instant 效果不能挂持续的通道贡献/);
  assert.match(failure(() => runtime.applyEffect(hero, { id: 'Effect.Bad', lifetime: 'Instant', writes: [{ attribute: 'Health', op: 'AddCurrent', source: { configKey: 'heal' } }] })).message, /找不到配置参数「heal」/);

  // After 持续 Buff：持续 3 拍，最多 3 层
  const buff = {
    id: 'Effect.Fury', lifetime: 'After', duration: DURATION, stack: { limit: 3, policy: 'KeepDuration', overflowPolicy: 'RejectNew' },
    modifiers: [{ attribute: 'Attack', channel: 'flat', source: { const: 20 } }],
  };
  runtime.applyEffect(hero, buff);
  runtime.applyEffect(hero, buff);
  pipeline.step(1); // 剩 2 拍
  assert.equal(readCurrent(world, hero, atk), 140);
  assert.equal(runtime.listActiveEffects(hero)[0].stacks, 2);

  // 满 3 层后再施加：RejectNew 原样拒绝
  const instanceId = runtime.listActiveEffects(hero)[0].instanceId;
  assert.deepEqual(runtime.applyEffect(hero, buff), { instanceId, accepted: true });
  assert.equal(runtime.applyEffect(hero, buff).accepted, false);
  pipeline.step(1); // 剩 1 拍；常量贡献按层数放大
  assert.equal(runtime.listActiveEffects(hero)[0].stacks, 3);
  assert.equal(readCurrent(world, hero, atk), 160);

  // 下一拍到期卸载
  pipeline.step(1);
  assert.equal(runtime.listActiveEffects(hero).length, 0);
  assert.equal(readCurrent(world, hero, atk), 100);
});

test('叠层：三个时长策略各自怎么变，RemoveOldest 在满层时换层不涨层', () => {
  const { schema, world } = makeTestWorld();
  const runtime = createEffectRuntime(world);
  const hero = makeHero(schema, world, createSystemGroup('GAS', [createEffectLifetimeSystem(runtime), createAttributeAggregatorSystem(world)]), { Attack: 10, MaxHealth: 100, Health: 100 });
  const active = () => runtime.listActiveEffects(hero)[0];
  const twoTicks = { durationTicks: 2, periodTicks: 0, clockId: 'FixedFrame' };

  runtime.applyEffect(hero, { id: 'Refresh', lifetime: 'After', duration: twoTicks, stack: { limit: 0, policy: 'RefreshDuration', overflowPolicy: 'RejectNew' } });
  runtime.tickEffects(1);
  runtime.applyEffect(hero, { id: 'Refresh', lifetime: 'After', duration: twoTicks, stack: { limit: 0, policy: 'RefreshDuration', overflowPolicy: 'RejectNew' } });
  assert.equal(active().stacks, 2, 'limit 0 = 不限层数');
  assert.equal(active().remainingTicks, 2, 'RefreshDuration：叠层时剩余时间重置');

  runtime.removeEffect(active().instanceId);
  runtime.applyEffect(hero, { id: 'Add', lifetime: 'After', duration: twoTicks, stack: { limit: 3, policy: 'AddDuration', overflowPolicy: 'RemoveOldest' } });
  runtime.applyEffect(hero, { id: 'Add', lifetime: 'After', duration: twoTicks, stack: { limit: 3, policy: 'AddDuration', overflowPolicy: 'RemoveOldest' } });
  assert.equal(active().remainingTicks, 4, 'AddDuration：叠层时累加时长');
  runtime.applyEffect(hero, { id: 'Add', lifetime: 'After', duration: twoTicks, stack: { limit: 3, policy: 'AddDuration', overflowPolicy: 'RemoveOldest' } });
  assert.equal(active().stacks, 3);
  assert.equal(runtime.applyEffect(hero, { id: 'Add', lifetime: 'After', duration: twoTicks, stack: { limit: 3, policy: 'AddDuration', overflowPolicy: 'RemoveOldest' } }).accepted, true);
  assert.equal(active().stacks, 3, 'RemoveOldest：满层后再施加，层数不变');
  assert.equal(active().remainingTicks, 8, '被接受的那一层照样按 AddDuration 加时长');

  runtime.removeEffect(active().instanceId);
  runtime.applyEffect(hero, { id: 'Keep', lifetime: 'After', duration: twoTicks, stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' } });
  runtime.tickEffects(1);
  runtime.applyEffect(hero, { id: 'Keep', lifetime: 'After', duration: twoTicks, stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' } });
  assert.equal(active().remainingTicks, 1, 'KeepDuration：叠层不动剩余时间');
});

test('EffectRuntime：周期扣血 + 授予标签（不死标签保底 1 血，到期后回退）', () => {
  const { schema, world } = makeTestWorld();
  const hp = schema.ids.get('Health');
  const undyingTagId = schema.tags.ids.get('Status.Undying');
  const runtime = createEffectRuntime(world);
  const pipeline = createSystemGroup('GAS', [createEffectLifetimeSystem(runtime), createAttributeAggregatorSystem(world)]);
  const hero = makeHero(schema, world, pipeline, { MaxHealth: 100, Health: 50 });

  // 挂 2 拍不死标签：每层 1 个，可以叠 2 层
  const undying = { id: 'Effect.Undying', lifetime: 'After', duration: { durationTicks: 2, periodTicks: 0, clockId: 'FixedFrame' }, stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, grantedTags: [{ tag: 'Status.Undying', formula: 'Linear', amount: 1 }] };
  runtime.applyEffect(hero, undying);
  assert.equal(readTagCount(world, hero, undyingTagId), 1);
  runtime.applyEffect(hero, undying);
  assert.equal(readTagCount(world, hero, undyingTagId), 2);

  // 挂每 1 拍扣 60 血的持续流血（持续 3 拍）
  runtime.applyEffect(hero, { id: 'Effect.Bleed', lifetime: 'After', duration: { durationTicks: 3, periodTicks: 1, clockId: 'FixedFrame' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -60 } }] });

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1, '带不死标签，保底 1 血');

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1);
  assert.equal(readTagCount(world, hero, undyingTagId), 0, '不死标签到期，两层一起回退');

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 0, '不死标签已消失，流血把血扣到 0');
});

test('授予标签的三种公式与到期条件：标签没了效果就到期，Effective 看下级', () => {
  const attackDef = { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID };
  const schema = compileDefinitions({ Attack: attackDef }, CORE_GRAPHS, { tags: ['Status.Slow', 'Status.Stun', 'Status.Root', 'Status'] });
  const world = createWorld(schema, 4);
  const hero = createGasEntity(world);
  initBase(world, hero, [50]);
  const runtime = createEffectRuntime(world);
  const idOf = (tag) => schema.tags.ids.get(tag);
  const count = (tag) => readTagCount(world, hero, idOf(tag));
  const ids = () => runtime.listActiveEffects(hero).map((effect) => effect.id);
  const infinite = (id, extra) => ({ id, lifetime: 'Infinite', stack: { limit: 0, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, ...extra });

  // 没登记的标签：施加失败关闭
  const bareWorld = createWorld(compileDefinitions({ Attack: attackDef }, CORE_GRAPHS), 2);
  const loner = createGasEntity(bareWorld);
  initBase(bareWorld, loner, [1]);
  assert.match(failure(() => createEffectRuntime(bareWorld).applyEffect(loner, infinite('X', { grantedTags: [{ tag: 'Status.Slow', formula: 'Fixed', amount: 1 }] }))).message, /没有登记/);

  runtime.applyEffect(hero, infinite('Fixed', { grantedTags: [{ tag: 'Status.Slow', formula: 'Fixed', amount: 2 }] }));
  runtime.applyEffect(hero, infinite('Fixed', { grantedTags: [{ tag: 'Status.Slow', formula: 'Fixed', amount: 2 }] }));
  assert.equal(count('Status.Slow'), 2, 'Fixed：不管几层都是 amount');

  // TagAbsent：标签出现的那一拍到期；TagPresent：标签消失的那一拍到期
  runtime.applyEffect(hero, infinite('Absent', { expireCondition: { kind: 'TagAbsent', tag: 'Status.Root', sense: 'Raw' } }));
  setTagCount(world, hero, idOf('Status.Root'), 1);
  runtime.tickEffects(1);
  assert.equal(ids().includes('Absent'), false, 'TagAbsent：标签出现即到期');
  const rooted = runtime.applyEffect(hero, infinite('Rooted', { modifiers: [{ attribute: 'Attack', channel: 'flat', source: { const: 5 } }], expireCondition: { kind: 'TagPresent', tag: 'Status.Root', sense: 'Raw' } }));
  runtime.tickEffects(1);
  assert.equal(ids().includes('Rooted'), true, '标签在，效果留着');
  setTagCount(world, hero, idOf('Status.Root'), 0);
  runtime.tickEffects(1);
  assert.equal(runtime.listActiveEffects(hero).some((effect) => effect.instanceId === rooted.instanceId), false, '条件不成立的那一拍到期');

  runtime.applyEffect(hero, infinite('LinearPlusBase', { stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, grantedTags: [{ tag: 'Status.Stun', formula: 'LinearPlusBase', amount: 3, base: 1 }] }));
  assert.equal(count('Status.Stun'), 4, 'LinearPlusBase：base + 层数 × amount');

  // Effective：自身或任一下级有计数都算存在
  const effective = runtime.applyEffect(hero, infinite('Effective', { expireCondition: { kind: 'TagPresent', tag: 'Status', sense: 'Effective' } }));
  runtime.tickEffects(1);
  assert.equal(ids().includes('Effective'), true, '下级 Status.Stun / Status.Slow 有计数，Status 有效存在');
  for (const effect of runtime.listActiveEffects(hero).filter((item) => item.id !== 'Effective')) runtime.removeEffect(effect.instanceId);
  runtime.tickEffects(1);
  assert.equal(count('Status.Stun'), 0, '移除时精确回退');
  assert.equal(runtime.listActiveEffects(hero).some((effect) => effect.instanceId === effective.instanceId), false, '下级都没了，Status 的有效存在也不成立');
});


test('EffectRuntime：图幅度 Snapshot（施加时快照）与 Live（动态追踪）语义区分，配置参数带类型', () => {
  const graphs = {
    ...CORE_GRAPHS,
    'Mod.Graph.FromMaxHp': {
      id: 'Mod.Graph.FromMaxHp', kind: 'Formula',
      nodes: [{ id: 'hp', op: 'LoadSelfAttribute', attribute: 'MaxHealth' }, { id: 'k', op: 'LoadConfigFloat', configKey: 'ratio' }, { id: 'mul', op: 'MulFloat' }],
      valueEdges: [{ from: 'hp', to: 'mul', toPort: 'a' }, { from: 'k', to: 'mul', toPort: 'b' }],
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
  const pipeline = createSystemGroup('GAS', [createEffectLifetimeSystem(runtime), createAttributeAggregatorSystem(world)]);
  const hero = makeHero(schema, world, pipeline, { MaxHealth: 100, Attack: 50 });
  const configParams = { ratio: { type: 'Float', value: 0.1 } };

  runtime.applyEffect(hero, { id: 'Effect.SnapBuff', lifetime: 'Infinite', configParams, modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Snapshot', source: { graph: 'Mod.Graph.FromMaxHp' } }] });
  runtime.applyEffect(hero, { id: 'Effect.LiveBuff', lifetime: 'Infinite', configParams, modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Live', source: { graph: 'Mod.Graph.FromMaxHp' } }] });
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 70);

  runtime.applyEffect(hero, { id: 'Effect.MaxHpUp', lifetime: 'Infinite', modifiers: [{ attribute: 'MaxHealth', channel: 'flat', source: { const: 100 } }] });
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, maxHp), 200);
  assert.equal(readCurrent(world, hero, atk), 80, '只有 Live 那条跟着 MaxHealth 变');

  // 配置参数类型不对、或者根本没声明，施加时失败关闭
  const fromMaxHp = (id, extra) => ({ id, lifetime: 'Infinite', modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Live', source: { graph: 'Mod.Graph.FromMaxHp' } }], ...extra });
  assert.match(messages(failure(() => runtime.applyEffect(hero, fromMaxHp('Effect.Int', { configParams: { ratio: { type: 'Int', value: 1.5 } } }))).issues), /configParams\.ratio\.value: Int 参数的 value 必须是整数/);
  assert.match(failure(() => runtime.applyEffect(hero, fromMaxHp('Effect.None'))).message, /找不到配置参数「ratio」/);
  assert.match(messages(failure(() => runtime.applyEffect(hero, { ...fromMaxHp('Effect.NoEval', { configParams }), modifiers: [{ attribute: 'Attack', channel: 'flat', source: { graph: 'Mod.Graph.FromMaxHp' } }] })).issues), /modifiers\[0\]\.eval: 图幅度必须声明 eval/);
});

test('同拍先后与新的失败关闭：周期 writes 先于到期检查；除零、标签容量、Instant 读叠层、Live 自读都拦下', () => {
  const graphs = {
    ...CORE_GRAPHS,
    'Mod.Graph.PerStack': { id: 'Mod.Graph.PerStack', kind: 'Formula', nodes: [{ id: 's', op: 'LoadEffectStack' }] },
    'Mod.Graph.SelfLive': {
      id: 'Mod.Graph.SelfLive', kind: 'Formula',
      nodes: [{ id: 'a', op: 'LoadSelfAttribute', attribute: 'Attack' }, { id: 'two', op: 'ConstFloat', floatValue: 2 }, { id: 'mul', op: 'MulFloat' }],
      valueEdges: [{ from: 'a', to: 'mul', toPort: 'a' }, { from: 'two', to: 'mul', toPort: 'b' }],
    },
  };
  const defs = {
    Attack: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
    Health: { mode: 'Direct', constraints: { min: { const: 0 }, max: { const: 1000 } } },
  };
  const tags = ['Status.Root', ...Array.from({ length: 17 }, (_, i) => `Status.T${i}`)];
  const schema = compileDefinitions(defs, graphs, { tags, magnitudeGraphIds: ['Mod.Graph.PerStack', 'Mod.Graph.SelfLive'] });
  const world = createWorld(schema, 2);
  const runtime = createEffectRuntime(world);
  const hero = createGasEntity(world);
  const init = new Array(schema.count).fill(0);
  init[schema.ids.get('Health')] = 100;
  initBase(world, hero, init);
  const hp = schema.ids.get('Health');
  const root = schema.tags.ids.get('Status.Root');
  const codeOf = (fn) => failure(fn).code;

  // 到期条件不成立的那一拍，到期的周期 writes 照样先执行（与 C# EffectLifetimeSystem 同序）
  setTagCount(world, hero, root, 1);
  runtime.applyEffect(hero, { id: 'Guard', lifetime: 'Infinite', duration: { durationTicks: 0, periodTicks: 1, clockId: 'FixedFrame' }, expireCondition: { kind: 'TagPresent', tag: 'Status.Root', sense: 'Raw' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: 10 } }] });
  setTagCount(world, hero, root, 0);
  runtime.tickEffects(1);
  assert.equal(readCurrent(world, hero, hp), 110, '条件失效的那一拍先执行周期 writes');
  assert.equal(runtime.listActiveEffects(hero).length, 0, '然后到期');

  // 时长到点的最后一拍如果也是周期拍：先执行最后一次 writes，再到期
  runtime.applyEffect(hero, { id: 'Bleed', lifetime: 'After', duration: { durationTicks: 3, periodTicks: 3, clockId: 'FixedFrame' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -30 } }] });
  runtime.tickEffects(3);
  assert.equal(readCurrent(world, hero, hp), 80, '到期那一拍的周期 writes 执行了');
  assert.equal(runtime.listActiveEffects(hero).length, 0);

  // Instant 没有叠层：读 LoadEffectStack 的幅度图拦下
  assert.equal(codeOf(() => runtime.applyEffect(hero, { id: 'X', lifetime: 'Instant', writes: [{ attribute: 'Health', op: 'AddCurrent', source: { graph: 'Mod.Graph.PerStack' } }] })), 'GAS.EFFECT.ERR.StackOnInstant');
  // Live 幅度图读它自己挂的属性：拦下
  assert.equal(codeOf(() => runtime.applyEffect(hero, { id: 'Y', lifetime: 'Infinite', modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Live', source: { graph: 'Mod.Graph.SelfLive' } }] })), 'GAS.EFFECT.ERR.LiveSelfRead');
  // 标签容量：一个实体同时最多 16 个标签带计数
  tags.slice(1, 17).forEach((tag) => setTagCount(world, hero, schema.tags.ids.get(tag), 1));
  assert.equal(codeOf(() => setTagCount(world, hero, schema.tags.ids.get(tags[17]), 1)), 'GAS.WORLD.ERR.TagCountOverflow');
  // 除数为 0：失败关闭
  assert.equal(failure(() => strictArithmetic.div(1, 0)).code, 'GAS.FORMULA.ERR.DivideByZero');
  assert.equal(failure(() => fastArithmetic.div(1, 0)).code, 'GAS.FORMULA.ERR.DivideByZero');
});

test('Snapshot 图幅度每层各一份：新层加进来时各算一次，RemoveOldest 撤掉最旧一层的快照', () => {
  const graphs = {
    ...CORE_GRAPHS,
    'Mod.Graph.TenthOfMaxHp': {
      id: 'Mod.Graph.TenthOfMaxHp', kind: 'Formula',
      nodes: [{ id: 'hp', op: 'LoadSelfAttribute', attribute: 'MaxHealth' }, { id: 'tenth', op: 'ConstFloat', floatValue: 0.1 }, { id: 'mul', op: 'MulFloat' }],
      valueEdges: [{ from: 'hp', to: 'mul', toPort: 'a' }, { from: 'tenth', to: 'mul', toPort: 'b' }],
    },
  };
  const defs = {
    MaxHealth: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
    Attack: { mode: 'Computed', channels: STANDARD_CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
  };
  const schema = compileDefinitions(defs, graphs, { magnitudeGraphIds: ['Mod.Graph.TenthOfMaxHp'] });
  const world = createWorld(schema, 2);
  const runtime = createEffectRuntime(world);
  const pipeline = createSystemGroup('GAS', [createEffectLifetimeSystem(runtime), createAttributeAggregatorSystem(world)]);
  const hero = makeHero(schema, world, pipeline, { MaxHealth: 100, Attack: 50 });
  const atk = schema.ids.get('Attack');
  const snapshot = (overflowPolicy) => ({ id: 'SnapshotShield', lifetime: 'Infinite', stack: { limit: 3, policy: 'KeepDuration', overflowPolicy }, modifiers: [{ attribute: 'Attack', channel: 'flat', eval: 'Snapshot', source: { graph: 'Mod.Graph.TenthOfMaxHp' } }] });

  runtime.applyEffect(hero, snapshot('RejectNew'));
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 60, '第 1 层：100 的 10%');

  setBase(world, hero, schema.ids.get('MaxHealth'), 200);
  pipeline.step(1);
  runtime.applyEffect(hero, snapshot('RejectNew'));
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 80, '第 2 层在 200 时加进来：+20；第 1 层的快照还是 10（50 + 10 + 20）');

  runtime.applyEffect(hero, snapshot('RejectNew'));
  runtime.applyEffect(hero, snapshot('RejectNew'));
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 100, '第 3 层 +20 到 100；满 3 层后 RejectNew 整次拒绝');

  for (const effect of runtime.listActiveEffects(hero)) runtime.removeEffect(effect.instanceId);
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 50, '移除时每一层的贡献都撤掉');

  [1, 2, 3].forEach(() => runtime.applyEffect(hero, snapshot('RemoveOldest')));
  runtime.applyEffect(hero, snapshot('RemoveOldest'));
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 110, 'RemoveOldest：撤掉最旧一层的快照（10），加进新的一层（20），层数不变');
});
