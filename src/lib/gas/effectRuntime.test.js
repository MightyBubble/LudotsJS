import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import { createWorld, createGasEntity, initBase, readCurrent, readTagCount, setTagCount, setBase } from './aggregator.js';
import { createEffectRuntime, createEffectLifetimeSystem, validateEffectTemplate, tagContribution } from './effectRuntime.js';
import { validateEffectTemplateBlocks } from './effectTemplateBlocks.js';
import { ContractError } from './errors.js';
import { buildGasRuntimeFiles } from '../runtime/gasRuntimeExport.js';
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
  pipeline.step(1); // 施加当拍的结算：剩 2 拍
  assert.equal(readCurrent(world, hero, atk), 140);
  assert.equal(runtime.listActiveEffects(hero)[0].stacks, 2);

  // 满 3 层后再施加：RejectNew 原样拒绝
  const instanceId = runtime.listActiveEffects(hero)[0].instanceId;
  assert.deepEqual(runtime.applyEffect(hero, buff), { instanceId, accepted: true });
  assert.equal(runtime.applyEffect(hero, buff).accepted, false);
  pipeline.step(1); // 剩 1 拍；常量贡献按层数放大
  assert.equal(runtime.listActiveEffects(hero)[0].stacks, 3);
  assert.equal(readCurrent(world, hero, atk), 160);

  // 持续 3 拍 = 参与 3 次结算（施加当拍算第 1 次，和 C# 一样：施加当拍就聚合）
  pipeline.step(1);
  assert.equal(readCurrent(world, hero, atk), 160, '第 3 拍结算时还在');
  assert.equal(runtime.listActiveEffects(hero)[0].remainingTicks, 1, '剩余拍数 = 距到期还有几拍（和 C# 的 RemainingTicks 同一个数）：下一次结算到期');
  // 第 4 次结算到期卸载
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
  runtime.tickEffects(1);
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

  // 挂每 1 拍扣 60 血的持续流血（持续 3 拍）：施加当拍就先扣一次
  runtime.applyEffect(hero, { id: 'Effect.Bleed', lifetime: 'After', duration: { durationTicks: 3, periodTicks: 1, clockId: 'FixedFrame' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -60 } }] });
  assert.equal(readCurrent(world, hero, hp), 1, '施加当拍先扣一次：50 − 60，不死钳制到 1');

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1, '带不死标签，保底 1 血');

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 1);
  assert.equal(readTagCount(world, hero, undyingTagId), 2, '不死标签持续 2 拍：施加当拍算第 1 次，这时还参与了一次结算');

  pipeline.step(1);
  assert.equal(readTagCount(world, hero, undyingTagId), 0, '不死标签到期，两层一起回退');
  assert.equal(readCurrent(world, hero, hp), 1, '到期那一拍先执行流血的周期 writes（仍被钳到 1），不死效果再到期');

  pipeline.step(1);
  assert.equal(readCurrent(world, hero, hp), 0, '不死标签已消失，流血把血扣到 0');
  assert.equal(runtime.listActiveEffects(hero).length, 0, '流血持续 3 拍后到期：施加当拍 + 3 个周期拍，共写入 4 次');
});

test('授予标签的三种公式与到期条件：标签没了效果就到期，Effective 只看标签自己', () => {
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

  // Effective 和 Raw 一样只看标签自己的计数，不把下级算进来（和 C# TagOps.HasTag 一致）
  const effective = runtime.applyEffect(hero, infinite('Effective', { expireCondition: { kind: 'TagPresent', tag: 'Status', sense: 'Effective' } }));
  assert.equal(effective.expiredOnApply, true, 'Status 自己没有计数：下级 Status.Stun / Status.Slow 有计数也不算有效存在，施加当拍就到期');
  assert.equal(ids().includes('Effective'), false);
  setTagCount(world, hero, idOf('Status'), 1);
  const effectiveOn = runtime.applyEffect(hero, infinite('EffectiveOn', { expireCondition: { kind: 'TagPresent', tag: 'Status', sense: 'Effective' } }));
  runtime.tickEffects(1);
  assert.equal(runtime.listActiveEffects(hero).some((effect) => effect.instanceId === effectiveOn.instanceId), true, 'Status 自己有计数才算有效存在');
  setTagCount(world, hero, idOf('Status'), 0);
  runtime.tickEffects(1);
  assert.equal(runtime.listActiveEffects(hero).some((effect) => effect.instanceId === effectiveOn.instanceId), false, '计数归零的那一拍到期');

  for (const effect of runtime.listActiveEffects(hero)) runtime.removeEffect(effect.instanceId);
  runtime.tickEffects(1);
  assert.equal(count('Status.Stun'), 0, '移除时精确回退');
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

  // 施加当拍就写一次；到期条件从施加当拍起检查：条件在施加后立刻失效的，当拍结算就到期（没有周期写入）
  setTagCount(world, hero, root, 1);
  const guard = { id: 'Guard', lifetime: 'Infinite', duration: { durationTicks: 0, periodTicks: 1, clockId: 'FixedFrame' }, expireCondition: { kind: 'TagPresent', tag: 'Status.Root', sense: 'Raw' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: 10 } }] };
  runtime.applyEffect(hero, guard);
  assert.equal(readCurrent(world, hero, hp), 110, '施加当拍执行一次 writes');
  setTagCount(world, hero, root, 0);
  runtime.tickEffects(1);
  assert.equal(readCurrent(world, hero, hp), 110, '施加当拍的结算没有周期写入：第一个周期拍在施加拍 + 1');
  assert.equal(runtime.listActiveEffects(hero).length, 0, '条件已不成立：到期');

  // 条件在周期拍失效：那一拍的周期 writes 照样先执行，再到期（与 C# EffectLifetimeSystem 同序）
  setTagCount(world, hero, root, 1);
  runtime.applyEffect(hero, guard);
  runtime.tickEffects(1);
  assert.equal(readCurrent(world, hero, hp), 120, '施加当拍 +10');
  setTagCount(world, hero, root, 0);
  runtime.tickEffects(1);
  assert.equal(readCurrent(world, hero, hp), 130, '条件失效的那一拍也是周期拍：先执行周期 writes，再到期');
  assert.equal(runtime.listActiveEffects(hero).length, 0, '然后到期');

  // 时长到点的最后一拍如果也是周期拍：先执行最后一次 writes，再到期
  runtime.applyEffect(hero, { id: 'Bleed', lifetime: 'After', duration: { durationTicks: 3, periodTicks: 3, clockId: 'FixedFrame' }, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -30 } }] });
  assert.equal(readCurrent(world, hero, hp), 100, '施加当拍扣 30');
  runtime.tickEffects(3);
  assert.equal(readCurrent(world, hero, hp), 100, '持续 3 拍、每 3 拍一跳：中间三拍没有周期拍');
  assert.equal(runtime.listActiveEffects(hero).length, 1, '持续 3 拍 = 参与 3 次结算，这时还没到期');
  runtime.tickEffects(1);
  assert.equal(readCurrent(world, hero, hp), 70, '到期那一拍的周期 writes 执行了（施加当拍 + 到期拍，共 2 次）');
  assert.equal(runtime.listActiveEffects(hero).length, 0);

  // 施加时到期条件就不成立：当拍那次 writes 照样执行，然后立刻到期回退
  assert.deepEqual(runtime.applyEffect(hero, guard), { instanceId: 4, accepted: true, expiredOnApply: true });
  assert.equal(readCurrent(world, hero, hp), 80, '施加当拍那次 writes 照样执行');
  assert.equal(runtime.listActiveEffects(hero).length, 0, '随即到期');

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

// ── 效果预设块的校验对齐 C# EffectTemplateLoader（effectTemplateBlocks.js）──

const BLOCK_REFS = {
  effects: [{ effect_id: 'Effect.Payload' }],
  actionGraphs: [{ action_id: 'Graph.A' }, { action_id: 'Graph.B' }],
  tags: [{ full_path: 'Event.Explode' }],
};
const SPATIAL = { kind: 'BuiltinSpatial', shape: 'Circle', radius: 300 };
const VALID_PROJECTILE = { speed: 100, range: 800, arcHeight: 0, hitEffect: 'Effect.Payload', impactEffect: 'Effect.Payload', presentationEffect: 'Effect.Payload', travelMode: 'Direction', impactPolicy: 'ContinueOnHit', collisionHalfWidth: 20, collisionRelationFilter: 'Enemy', collisionExcludeSource: true, maxHitCount: 8 };
const VALID_REVEAL = { radius: 100, scope: 'self', layers: ['Fog'], memoryTtlTicks: 5, detectionStrength: 128 };
const VALID_STORED_TARGET = { targetKindKey: 'order.kind', targetPositionKey: 'order.pos', targetEntityKey: 'order.entity', hexQKey: 'order.q', hexRKey: 'order.r' };

// Search / PeriodicSearch 必须同时带 targetQuery 和 targetDispatch；合法用例里的目标三件套都配齐。
const SEARCH_TARGETS = { targetQuery: SPATIAL, targetDispatch: { payloadEffect: 'Effect.Payload' } };

test('效果预设块的校验对齐 C# EffectTemplateLoader：每个块的合法模板通过', () => {
  const legal = [
    { name: 'targetQuery Circle', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { ...SPATIAL, origin: 'Source' } } },
    { name: 'targetQuery Ring（innerRadius 允许 0）', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Ring', radius: 500, innerRadius: 0, origin: 'Default' } } },
    { name: 'targetQuery Cone', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Cone', radius: 600, halfAngle: 30 } } },
    { name: 'targetQuery Rectangle 带 rotation', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Rectangle', halfWidth: 200, halfHeight: 100, rotation: 45 } } },
    { name: 'targetQuery Line', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Line', length: 800, halfWidth: 50 } } },
    { name: 'targetQuery GraphProgram', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'GraphProgram', graphProgramId: 3 } } },
    { name: 'targetFilter', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetFilter: { relationFilter: 'Enemy', excludeSource: true, maxTargets: 5, layerMask: ['Unit'] } } },
    { name: 'targetFilter 关系过滤填 All', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetFilter: { relationFilter: 'All', excludeSource: false, maxTargets: 0 } } },
    { name: 'targetDispatch preset', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: { preset: 'AoeDamage', payloadEffect: 'Effect.Payload' } } },
    { name: 'targetDispatch 不写 payloadEffect（由调用方通过 _ep.payloadEffectId 传）', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: {} } },
    { name: 'targetDispatch contextMapping', template: { presetType: 'PeriodicSearch', lifetime: 'After', duration: { durationTicks: 10, periodTicks: 2, clockId: 'FixedFrame' }, targetQuery: SPATIAL, targetDispatch: { payloadEffect: 'Effect.Payload', contextMapping: { payloadSource: 'OriginalTarget', payloadTarget: 'ResolvedEntity', payloadTargetContext: 'OriginalTarget' } } } },
    { name: 'projectile ContinueOnHit', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: VALID_PROJECTILE } },
    { name: 'projectile DestroyOnFirstHit + maxHitCount 1', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactPolicy: 'DestroyOnFirstHit', maxHitCount: 1 } } },
    { name: 'projectile 不写可选的两个效果字段', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactEffect: undefined, presentationEffect: undefined } } },
    { name: 'unitCreation Scatter', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 3, placementPattern: 'Scatter', offsetRadius: 50 } } },
    { name: 'unitCreation Circle', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { templateId: 'Tpl.Turret', count: 2, placementPattern: 'Circle', facingPattern: 'RadialOutward', placementRadiusCm: 100, placementStartAngleDeg: 0, copySourcePlayerOwner: true, linkSourceAsParent: true, onSpawnEffect: 'Effect.Payload' } } },
    { name: 'displacement Fixed', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'Fixed', fixedDirectionDeg: 90, totalDistanceCm: 200, totalDurationTicks: 10, overrideNavigation: true } } },
    { name: 'displacement ToTarget', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'ToTarget', totalDistanceCm: 200, totalDurationTicks: 10, overrideNavigation: false } } },
    { name: 'relation SetParent', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'SetParent', subject: 'Target', parent: 'Source', snapSubjectToParentPosition: false } } },
    { name: 'relation EnsureLink', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'EnsureLink', subject: 'Source', parent: 'Target', relationshipType: 'ChildOf' } } },
    { name: 'relation RemoveParent', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'RemoveParent', subject: 'Target' } } },
    { name: 'revealArea Instant', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: VALID_REVEAL } },
    { name: 'revealArea After 周期刷新', template: { presetType: 'RevealArea', lifetime: 'After', duration: { durationTicks: 10, periodTicks: 2, clockId: 'FixedFrame' }, revealArea: VALID_REVEAL } },
    { name: 'submitOrderFromBlackboard', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { source: 'Target', target: 'Source', storedTarget: VALID_STORED_TARGET, pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', entityOrderIntArg0: 0, submitMode: 'Queued' } } },
    { name: 'progression level', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: { id: 'Progression.Slay', scope: 'self', level: 2 } } },
    { name: 'progression delta', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: { id: 'Progression.Slay', scope: 'explicit', delta: 1 } } },
    { name: 'progression 都不填 = 直接完成', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: { id: 'Progression.Slay', scope: 'self' } } },
    { name: 'phaseGraphs', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnApply: { pre: 'Graph.A', post: 'Graph.B', skipMain: true }, OnExpire: { pre: 'Graph.A' } } } },
    { name: 'phaseListeners', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ listenEffectId: 'Effect.Payload', phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A', priority: 2 }, { listenTag: 'Damage', phase: 'OnExpire', scope: 'Target', action: 'Event', eventTag: 'Event.Explode' }] } },
  ];
  legal.forEach(({ name, template }) => assert.deepEqual(validateEffectTemplateBlocks(template, BLOCK_REFS), [], name));
});

test('效果预设块的校验对齐 C# EffectTemplateLoader：违反的规则报 error 且 field_path 指到具体字段', () => {
  const violations = [
    { name: 'displacement 块跑到别的预设', template: { presetType: 'InstantDamage', lifetime: 'Instant', displacement: { directionMode: 'Fixed', fixedDirectionDeg: 0, totalDistanceCm: 1, totalDurationTicks: 1, overrideNavigation: true } }, expect: ['displacement'] },
    { name: 'presetType 未设置时带块也拦下', template: { lifetime: 'Instant', projectile: VALID_PROJECTILE }, expect: ['projectile'] },
    { name: 'LaunchProjectile 缺 projectile 块', template: { presetType: 'LaunchProjectile', lifetime: 'Instant' }, expect: ['projectile'] },
    { name: 'Displacement 缺 displacement 块', template: { presetType: 'Displacement', lifetime: 'Instant' }, expect: ['displacement'] },
    { name: 'Relation 缺 relation 块', template: { presetType: 'Relation', lifetime: 'Instant' }, expect: ['relation'] },
    { name: 'CreateUnit 缺 unitCreation 块', template: { presetType: 'CreateUnit', lifetime: 'Instant' }, expect: ['unitCreation'] },
    { name: 'CompleteProgression 缺 progression 块', template: { presetType: 'CompleteProgression', lifetime: 'Instant' }, expect: ['progression'] },
    { name: 'SubmitOrderFromBlackboard 缺块', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant' }, expect: ['submitOrderFromBlackboard'] },
    { name: 'targetQuery.kind 必填', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: {} }, expect: ['targetQuery.kind'] },
    { name: 'targetQuery.kind 枚举', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'Spatial' } }, expect: ['targetQuery.kind'] },
    { name: 'BuiltinSpatial 不能带 graphProgramId', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { ...SPATIAL, graphProgramId: 3 } }, expect: ['targetQuery.graphProgramId'] },
    { name: 'Circle 缺 radius', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Circle' } }, expect: ['targetQuery.radius'] },
    { name: 'Circle radius 必须 > 0', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Circle', radius: 0 } }, expect: ['targetQuery.radius'] },
    { name: 'Circle 不能带 innerRadius / halfAngle', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Circle', radius: 5, innerRadius: 1, halfAngle: 10 } }, expect: ['targetQuery.innerRadius', 'targetQuery.halfAngle'] },
    { name: 'Ring innerRadius 必须 < radius', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Ring', radius: 5, innerRadius: 5 } }, expect: ['targetQuery.innerRadius'] },
    { name: 'Cone 缺 halfAngle', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Cone', radius: 5 } }, expect: ['targetQuery.halfAngle'] },
    { name: 'Line 不能带 radius / halfHeight', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Line', length: 10, halfWidth: 1, radius: 5, halfHeight: 1 } }, expect: ['targetQuery.radius', 'targetQuery.halfHeight'] },
    { name: 'Rectangle 缺 halfHeight', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'BuiltinSpatial', shape: 'Rectangle', halfWidth: 2 } }, expect: ['targetQuery.halfHeight'] },
    { name: 'origin 枚举', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { ...SPATIAL, origin: 'Center' } }, expect: ['targetQuery.origin'] },
    { name: 'GraphProgram 不能带形状字段和 origin', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'GraphProgram', graphProgramId: 1, shape: 'Circle', origin: 'Source', radius: 5 } }, expect: ['targetQuery.shape', 'targetQuery.origin', 'targetQuery.radius'] },
    { name: 'GraphProgram 缺 graphProgramId', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'GraphProgram' } }, expect: ['targetQuery.graphProgramId'] },
    { name: 'GraphProgram 的 graphProgramId 必须 > 0', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: { kind: 'GraphProgram', graphProgramId: 0 } }, expect: ['targetQuery.graphProgramId'] },
    { name: 'targetFilter 三项必填', template: { presetType: 'Search', lifetime: 'Instant', targetFilter: {} }, expect: ['targetFilter.relationFilter', 'targetFilter.excludeSource', 'targetFilter.maxTargets'] },
    { name: 'targetFilter.layerMask 项必须是非空字符串', template: { presetType: 'Search', lifetime: 'Instant', targetFilter: { relationFilter: 'Enemy', excludeSource: false, maxTargets: 0, layerMask: [''] } }, expect: ['targetFilter.layerMask[0]'] },
    { name: 'targetDispatch preset 和 contextMapping 互斥', template: { presetType: 'Search', lifetime: 'Instant', targetDispatch: { preset: 'AoeDamage', payloadEffect: 'Effect.Payload', contextMapping: { payloadSource: 'OriginalSource', payloadTarget: 'ResolvedEntity', payloadTargetContext: 'OriginalTarget' } } }, expect: ['targetDispatch.contextMapping'] },
    { name: 'contextMapping 三槽必填', template: { presetType: 'Search', lifetime: 'Instant', targetDispatch: { payloadEffect: 'Effect.Payload', contextMapping: { payloadSource: 'OriginalSource' } } }, expect: ['targetDispatch.contextMapping.payloadTarget', 'targetDispatch.contextMapping.payloadTargetContext'] },
    { name: 'contextMapping 槽枚举', template: { presetType: 'Search', lifetime: 'Instant', targetDispatch: { payloadEffect: 'Effect.Payload', contextMapping: { payloadSource: 'Resolved', payloadTarget: 'ResolvedEntity', payloadTargetContext: 'OriginalTarget' } } }, expect: ['targetDispatch.contextMapping.payloadSource'] },
    { name: 'payloadEffect 必须是存在的效果', template: { presetType: 'Search', lifetime: 'Instant', targetDispatch: { payloadEffect: 'Effect.Ghost' } }, expect: ['targetDispatch.payloadEffect'] },
    { name: 'payloadEffect 存在性只在有登记表时查', template: { presetType: 'Search', lifetime: 'Instant', targetDispatch: { payloadEffect: 'Effect.Ghost' } }, refs: {}, expect: [] },
    { name: 'projectile 缺 hitEffect', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, hitEffect: undefined } }, expect: ['projectile.hitEffect'] },
    { name: 'projectile 缺 speed / range / arcHeight', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, speed: undefined, range: undefined, arcHeight: undefined } }, expect: ['projectile.speed', 'projectile.range', 'projectile.arcHeight'] },
    { name: 'collisionHalfWidth 必须 > 0', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, collisionHalfWidth: 0 } }, expect: ['projectile.collisionHalfWidth'] },
    { name: 'collisionRelationFilter 必填', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, collisionRelationFilter: '' } }, expect: ['projectile.collisionRelationFilter'] },
    { name: 'maxHitCount 必须 1..32', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, maxHitCount: 33 } }, expect: ['projectile.maxHitCount'] },
    { name: 'maxHitCount 必填', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, maxHitCount: undefined } }, expect: ['projectile.maxHitCount'] },
    { name: 'travelMode 枚举', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, travelMode: 'Legacy' } }, expect: ['projectile.travelMode'] },
    { name: 'impactPolicy 枚举', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactPolicy: 'Legacy' } }, expect: ['projectile.impactPolicy'] },
    { name: 'impactEffect 必须是存在的效果', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactEffect: 'Effect.Ghost' } }, expect: ['projectile.impactEffect'] },
    { name: 'collisionExcludeSource=false 必须省略', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, collisionExcludeSource: false } }, expect: ['projectile.collisionExcludeSource'] },
    { name: 'unitCreation 来源必须二选一：都填', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', templateId: 'Tpl.Goblin', count: 1, placementPattern: 'Scatter' } }, expect: ['unitCreation'] },
    { name: 'unitCreation 来源必须二选一：都不填', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { count: 1, placementPattern: 'Scatter' } }, expect: ['unitCreation'] },
    { name: 'count 必填', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', placementPattern: 'Scatter' } }, expect: ['unitCreation.count'] },
    { name: 'count 必须 > 0（引擎只查整数，PRD 收紧）', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 0, placementPattern: 'Scatter' } }, expect: ['unitCreation.count'] },
    { name: 'placementPattern 枚举', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Grid' } }, expect: ['unitCreation.placementPattern'] },
    { name: 'Scatter 不能带 facingPattern / placementRadiusCm', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', facingPattern: 'RadialOutward', placementRadiusCm: 50 } }, expect: ['unitCreation.facingPattern', 'unitCreation.placementRadiusCm'] },
    { name: 'Scatter 的 offsetRadius 必须 ≥ 0', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', offsetRadius: -1 } }, expect: ['unitCreation.offsetRadius'] },
    { name: 'Circle 缺 placementRadiusCm / placementStartAngleDeg', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Circle' } }, expect: ['unitCreation.placementRadiusCm', 'unitCreation.placementStartAngleDeg'] },
    { name: 'Circle 的 placementRadiusCm 必须 > 0 且不能带 offsetRadius', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Circle', placementRadiusCm: 0, placementStartAngleDeg: 0, offsetRadius: 5 } }, expect: ['unitCreation.placementRadiusCm', 'unitCreation.offsetRadius'] },
    { name: 'facingPattern 枚举（RadialInward 引擎里不存在）', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Circle', placementRadiusCm: 10, placementStartAngleDeg: 0, facingPattern: 'RadialInward' } }, expect: ['unitCreation.facingPattern'] },
    { name: 'onSpawnEffect 必须是存在的效果', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', onSpawnEffect: 'Effect.Ghost' } }, expect: ['unitCreation.onSpawnEffect'] },
    { name: 'copySourcePlayerOwner=false 必须省略', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', copySourcePlayerOwner: false } }, expect: ['unitCreation.copySourcePlayerOwner'] },
    { name: 'linkSourceAsParent=false 必须省略', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', linkSourceAsParent: false } }, expect: ['unitCreation.linkSourceAsParent'] },
    { name: 'displacement 必填四项', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: {} }, expect: ['displacement.directionMode', 'displacement.totalDistanceCm', 'displacement.totalDurationTicks', 'displacement.overrideNavigation'] },
    { name: 'directionMode 枚举', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'Random', totalDistanceCm: 1, totalDurationTicks: 1, overrideNavigation: true } }, expect: ['displacement.directionMode'] },
    { name: 'Fixed 缺 fixedDirectionDeg', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'Fixed', totalDistanceCm: 1, totalDurationTicks: 1, overrideNavigation: true } }, expect: ['displacement.fixedDirectionDeg'] },
    { name: 'ToTarget 不能带 fixedDirectionDeg', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'ToTarget', fixedDirectionDeg: 90, totalDistanceCm: 1, totalDurationTicks: 1, overrideNavigation: true } }, expect: ['displacement.fixedDirectionDeg'] },
    { name: '距离和时长必须 > 0', template: { presetType: 'Displacement', lifetime: 'Instant', displacement: { directionMode: 'Fixed', fixedDirectionDeg: 0, totalDistanceCm: 0, totalDurationTicks: 0, overrideNavigation: true } }, expect: ['displacement.totalDistanceCm', 'displacement.totalDurationTicks'] },
    { name: 'relation.operation 枚举', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'Unlink', subject: 'Target' } }, expect: ['relation.operation'] },
    { name: 'relation.subject 不能是 None', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'RemoveParent', subject: 'None' } }, expect: ['relation.subject'] },
    { name: 'SetParent 缺 parent', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'SetParent', subject: 'Target' } }, expect: ['relation.parent'] },
    { name: 'EnsureLink 的 parent 不能是 None 且缺 relationshipType', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'EnsureLink', subject: 'Source', parent: 'None' } }, expect: ['relation.parent', 'relation.relationshipType'] },
    { name: 'relationshipType 仅 EnsureLink 可填', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'SetParent', subject: 'Target', parent: 'Source', snapSubjectToParentPosition: true, relationshipType: 'ChildOf' } }, expect: ['relation.relationshipType'] },
    { name: 'Attach 需要 localPose（编辑器字段未开放，导出必被引擎拒）', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'Attach', subject: 'Target', parent: 'Source' } }, expect: ['relation'] },
    { name: 'snapSubjectToParentPosition 仅 SetParent 可填（引擎直接忽略，PRD 拦下）', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'RemoveParent', subject: 'Target', snapSubjectToParentPosition: true } }, expect: ['relation.snapSubjectToParentPosition'] },
    { name: 'Detach 需要 detachPlacement（编辑器字段未开放，导出必被引擎拒）', template: { presetType: 'Relation', lifetime: 'Instant', relation: { operation: 'Detach', subject: 'Target' } }, expect: ['relation'] },
    { name: 'revealArea.radius 必须 > 0', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, radius: 0 } }, expect: ['revealArea.radius'] },
    { name: 'layers 非空', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, layers: [] } }, expect: ['revealArea.layers'] },
    { name: 'layers 最多 4 层（C# MaxLayers，不是 32）', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, layers: ['a', 'b', 'c', 'd', 'e'] } }, expect: ['revealArea.layers'] },
    { name: 'memoryTtlTicks ≥ 0', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, memoryTtlTicks: -1 } }, expect: ['revealArea.memoryTtlTicks'] },
    { name: 'detectionStrength 0..255', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, detectionStrength: 256 } }, expect: ['revealArea.detectionStrength'] },
    { name: 'scope 必填', template: { presetType: 'RevealArea', lifetime: 'Instant', revealArea: { ...VALID_REVEAL, scope: '' } }, expect: ['revealArea.scope'] },
    { name: 'revealArea 用 After 必须 periodTicks > 0', template: { presetType: 'RevealArea', lifetime: 'After', duration: { durationTicks: 10, periodTicks: 0, clockId: 'FixedFrame' }, revealArea: VALID_REVEAL }, expect: ['revealArea'] },
    { name: 'Infinite 不能带 revealArea', template: { presetType: 'RevealArea', lifetime: 'Infinite', revealArea: VALID_REVEAL }, expect: ['revealArea'] },
    { name: 'revealArea 只能用在 RevealArea 预设上', template: { presetType: 'None', lifetime: 'Instant', revealArea: VALID_REVEAL }, expect: ['revealArea'] },
    { name: 'RevealArea 预设必须带 revealArea 块', template: { presetType: 'RevealArea', lifetime: 'Instant' }, expect: ['revealArea'] },
    { name: 'Search 必须同时带 targetQuery 和 targetDispatch', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL }, expect: ['targetDispatch'] },
    { name: 'PeriodicSearch 缺 targetQuery', template: { presetType: 'PeriodicSearch', lifetime: 'After', duration: { durationTicks: 10, periodTicks: 2, clockId: 'FixedFrame' }, targetDispatch: { payloadEffect: 'Effect.Payload' } }, expect: ['targetQuery'] },
    { name: '目标三件套只能用在 Search / PeriodicSearch 上', template: { presetType: 'None', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: { payloadEffect: 'Effect.Payload' }, targetFilter: { relationFilter: 'All', excludeSource: false, maxTargets: 0 } }, expect: ['targetQuery', 'targetDispatch', 'targetFilter'] },
    { name: 'projectile.speed 必须 > 0（运行期速度 ≤ 0 的投射物直接销毁）', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, speed: 0 } }, expect: ['projectile.speed'] },
    { name: 'projectile.range 必须 > 0', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, range: 0 } }, expect: ['projectile.range'] },
    { name: 'projectile.arcHeight 必须 ≥ 0', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, arcHeight: -1 } }, expect: ['projectile.arcHeight'] },
    { name: 'DestroyOnFirstHit 时 maxHitCount 只能是 1（第一次命中就消失，上限再大不生效）', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactPolicy: 'DestroyOnFirstHit', maxHitCount: 3 } }, expect: ['projectile.maxHitCount'] },
    { name: 'origin 只对圆和圆环起作用：Cone 不能填', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Cone', radius: 600, halfAngle: 30, origin: 'Source' } }, expect: ['targetQuery.origin'] },
    { name: 'Line 不能填 origin', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Line', length: 800, halfWidth: 50, origin: 'Default' } }, expect: ['targetQuery.origin'] },
    { name: 'Rectangle 不能填 origin', template: { presetType: 'Search', lifetime: 'Instant', ...SEARCH_TARGETS, targetQuery: { kind: 'BuiltinSpatial', shape: 'Rectangle', halfWidth: 200, halfHeight: 100, origin: 'Source' } }, expect: ['targetQuery.origin'] },
    { name: '可选的引用字段不要写空字符串：impactEffect（引擎对这三个字段直接拒收）', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, impactEffect: '' } }, expect: ['projectile.impactEffect'] },
    { name: 'presentationEffect 空字符串', template: { presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, presentationEffect: '' } }, expect: ['projectile.presentationEffect'] },
    { name: 'payloadEffect 空字符串', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: { payloadEffect: '' } }, expect: ['targetDispatch.payloadEffect'] },
    { name: 'targetDispatch.preset 空字符串', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: { preset: '' } }, expect: ['targetDispatch.preset'] },
    { name: 'targetDispatch.preset 必须是分发预设表里的名字', template: { presetType: 'Search', lifetime: 'Instant', targetQuery: SPATIAL, targetDispatch: { preset: 'Ghost' } }, refs: { ...BLOCK_REFS, dispatchPresets: ['SourceToResolved'] }, expect: ['targetDispatch.preset'] },
    { name: 'onSpawnEffect 空字符串', template: { presetType: 'CreateUnit', lifetime: 'Instant', unitCreation: { unitType: 'Goblin', count: 1, placementPattern: 'Scatter', onSpawnEffect: '' } }, expect: ['unitCreation.onSpawnEffect'] },
    { name: 'listenEffectId 空字符串', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ listenEffectId: '', phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A' }] }, expect: ['phaseListeners[0].listenEffectId'] },
    { name: 'phaseGraphs.pre 空字符串', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnApply: { pre: '' } } }, expect: ['phaseGraphs.OnApply.pre'] },
    { name: 'storedTarget 必填', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', entityOrderIntArg0: 0, submitMode: 'Immediate' } }, expect: ['submitOrderFromBlackboard.storedTarget'] },
    { name: 'storedTarget 五键必填', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { storedTarget: { targetKindKey: 'k' }, pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', entityOrderIntArg0: 0, submitMode: 'Immediate' } }, expect: ['submitOrderFromBlackboard.storedTarget.targetPositionKey', 'submitOrderFromBlackboard.storedTarget.targetEntityKey', 'submitOrderFromBlackboard.storedTarget.hexQKey', 'submitOrderFromBlackboard.storedTarget.hexRKey'] },
    { name: 'source / target 不能是 None', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { source: 'None', target: 'None', storedTarget: VALID_STORED_TARGET, pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', entityOrderIntArg0: 0, submitMode: 'Immediate' } }, expect: ['submitOrderFromBlackboard'] },
    { name: 'submitMode 枚举', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { storedTarget: VALID_STORED_TARGET, pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', entityOrderIntArg0: 0, submitMode: 'Later' } }, expect: ['submitOrderFromBlackboard.submitMode'] },
    { name: '指令键必填', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { storedTarget: VALID_STORED_TARGET, entityOrderIntArg0: 0, submitMode: 'Immediate' } }, expect: ['submitOrderFromBlackboard.pointMoveOrderTypeKey', 'submitOrderFromBlackboard.entityOrderTypeKey'] },
    { name: 'entityOrderIntArg0 必填', template: { presetType: 'SubmitOrderFromBlackboard', lifetime: 'Instant', submitOrderFromBlackboard: { storedTarget: VALID_STORED_TARGET, pointMoveOrderTypeKey: 'MoveToPoint', entityOrderTypeKey: 'AttackEntity', submitMode: 'Immediate' } }, expect: ['submitOrderFromBlackboard.entityOrderIntArg0'] },
    { name: 'progression.id / scope 必填', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: {} }, expect: ['progression.id', 'progression.scope'] },
    { name: 'level 和 delta 互斥', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: { id: 'P', scope: 'self', level: 2, delta: 1 } }, expect: ['progression'] },
    { name: 'level / delta 必须 > 0', template: { presetType: 'CompleteProgression', lifetime: 'Instant', progression: { id: 'P', scope: 'self', level: 0, delta: 0 } }, expect: ['progression.level', 'progression.delta'] },
    { name: 'phaseGraphs 阶段名', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnBoom: { pre: 'Graph.A' } } }, expect: ['phaseGraphs.OnBoom'] },
    { name: 'phaseGraphs 值里只能有 pre / post / skipMain', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnApply: { pre: 'Graph.A', main: 'Graph.B' } } }, expect: ['phaseGraphs.OnApply.main'] },
    { name: 'phaseGraphs.pre 必须是存在的动作图', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnApply: { pre: 'Graph.Ghost' } } }, expect: ['phaseGraphs.OnApply.pre'] },
    { name: 'phaseGraphs.skipMain 必须是布尔', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: { OnApply: { skipMain: 'yes' } } }, expect: ['phaseGraphs.OnApply.skipMain'] },
    { name: '监听器 phase / scope / action', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnBoom', scope: 'Self', action: 'Dance' }] }, expect: ['phaseListeners[0].phase', 'phaseListeners[0].scope', 'phaseListeners[0].action'] },
    { name: 'action=Graph 缺 graphProgram', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnApply', scope: 'Source', action: 'Graph' }] }, expect: ['phaseListeners[0].graphProgram'] },
    { name: 'action=Graph 的 graphProgram 必须存在', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.Ghost' }] }, expect: ['phaseListeners[0].graphProgram'] },
    { name: 'action 不含 Graph 不能带 graphProgram', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnExpire', scope: 'Source', action: 'Event', eventTag: 'Event.Explode', graphProgram: 'Graph.A' }] }, expect: ['phaseListeners[0].graphProgram'] },
    { name: 'action=Event 缺 eventTag', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnExpire', scope: 'Target', action: 'Event' }] }, expect: ['phaseListeners[0].eventTag'] },
    { name: 'eventTag 必须是已登记的标签', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnExpire', scope: 'Target', action: 'Event', eventTag: 'Event.Ghost' }] }, expect: ['phaseListeners[0].eventTag'] },
    { name: 'action 不含 Event 不能带 eventTag', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A', eventTag: 'Event.Explode' }] }, expect: ['phaseListeners[0].eventTag'] },
    { name: '纯阶段不能派发事件', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ phase: 'OnPropose', scope: 'Target', action: 'Event', eventTag: 'Event.Explode' }] }, expect: ['phaseListeners[0].action'] },
    { name: 'listenEffectId 必须存在', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: [{ listenEffectId: 'Effect.Ghost', phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A' }] }, expect: ['phaseListeners[0].listenEffectId'] },
    { name: 'Instant 不能带监听器', template: { presetType: 'None', lifetime: 'Instant', phaseListeners: [{ phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A' }] }, expect: ['phaseListeners'] },
    { name: '监听器最多 8 个', template: { presetType: 'None', lifetime: 'Infinite', phaseListeners: Array.from({ length: 9 }, () => ({ phase: 'OnApply', scope: 'Source', action: 'Graph', graphProgram: 'Graph.A' })) }, expect: ['phaseListeners'] },
    { name: '旧写法 period 拦下', template: { presetType: 'None', lifetime: 'After', period: 3, duration: { durationTicks: 5, periodTicks: 3, clockId: 'FixedFrame' } }, expect: ['period'] },
    { name: '旧写法标量 duration 拦下', template: { presetType: 'None', lifetime: 'After', duration: 5 }, expect: ['duration'] },
    { name: '废弃的 lifecycleDeploy 拦下', template: { presetType: 'None', lifetime: 'Instant', lifecycleDeploy: {} }, expect: ['lifecycleDeploy'] },
    { name: '效果分类（tags）最多一个', template: { presetType: 'None', lifetime: 'Instant', tags: ['Damage', 'Buff'] }, expect: ['tags'] },
    { name: '效果分类项必须是非空字符串', template: { presetType: 'None', lifetime: 'Instant', tags: [''] }, expect: ['tags[0]'] },
    { name: '绑定步骤 8 阶段 × pre/post = 16 不超 24', template: { presetType: 'None', lifetime: 'Infinite', phaseGraphs: Object.fromEntries(['OnPropose', 'OnCalculate', 'OnResolve', 'OnHit', 'OnApply', 'OnPeriod', 'OnExpire', 'OnRemove'].map((phase) => [phase, { pre: 'Graph.A', post: 'Graph.B' }])) }, expect: [] },
  ];
  violations.forEach(({ name, template, refs = BLOCK_REFS, expect }) => {
    const issues = validateEffectTemplateBlocks(template, refs);
    expect.forEach((field_path) => {
      const hit = issues.find((item) => item.field_path === field_path);
      assert.ok(hit, `${name}：期望在 ${field_path} 报错，实际 [${messages(issues) || '无问题'}]`);
      assert.equal(hit.severity, 'error', name);
      assert.ok(hit.message && hit.fix, `${name}：${field_path} 的问题要有 message 和 fix`);
    });
  });
});

test('三条路径共用同一份块级校验：运行时施加失败关闭、validateEffectTemplate 带出块问题、导出拦截', () => {
  const { schema, world } = makeTestWorld();
  const runtime = createEffectRuntime(world);
  const hero = createGasEntity(world);
  initBase(world, hero, new Array(schema.count).fill(0));
  // 运行时施加：缺 hitEffect 的 projectile 模板整次失败关闭
  const badProjectile = { id: 'Effect.Shot', presetType: 'LaunchProjectile', lifetime: 'Instant', projectile: { ...VALID_PROJECTILE, hitEffect: undefined } };
  assert.match(messages(failure(() => runtime.applyEffect(hero, badProjectile)).issues), /projectile\.hitEffect: projectile\.hitEffect 必填/);
  // validateEffectTemplate 也带出块级问题（编辑器保存经 validateEffect 查，运行时施加经这里查）
  assert.match(messages(validateEffectTemplate({ id: 'E', lifetime: 'Instant', presetType: 'Displacement' })), /displacement: Displacement 预设必须带 displacement 块/);
  // 块合法的模板照常通过（JS 运行时不执行这些块，只负责把不合法的拦下）
  assert.deepEqual(validateEffectTemplate({ id: 'Effect.Plain', lifetime: 'Instant', writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: 1 } }] }), []);
  // 导出：同样的块问题阻断导出，field_path 带效果前缀
  const exported = buildGasRuntimeFiles({ effects: [{ effect_id: 'Effect.Shot', presetType: 'LaunchProjectile', lifetime: 'Instant', participatesInResponse: true, projectile: badProjectile.projectile }] });
  assert.equal(exported.blocked, true);
  assert.ok(exported.issues.some((item) => item.field_path === 'effects.Effect.Shot.projectile.hitEffect'), messages(exported.issues));
});

