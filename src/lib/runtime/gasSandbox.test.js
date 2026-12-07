import test from 'node:test';
import assert from 'node:assert/strict';
import { runGasSandbox, mergeConfigParams, configKeysOfGraph } from './gasSandbox.js';
import { STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from './coreGraphs.js';

const messages = (issues) => issues.map((item) => `${item.field_path}: ${item.message}`).join('\n');

// 幅度图：每级 × 等级标签数。画布格式，节点类型就是编译器 op 名。
const perLevel = {
  graph_id: 'Mod.Graph.PerLevel', name: '按等级成长', usage: 'curve', return_type: 'number',
  graph_definition: JSON.stringify({
    nodes: [
      { id: 'per', type: 'LoadConfigFloat', position: { x: 0, y: 0 }, data: { configKey: 'per_level' }, inputs: [], outputs: [{ id: 'value', type: 'number' }] },
      { id: 'level', type: 'GetSelfTagCount', position: { x: 0, y: 120 }, data: { tag: 'Level.LevelUp' }, inputs: [], outputs: [{ id: 'value', type: 'number' }] },
      { id: 'mul', type: 'MulFloat', position: { x: 240, y: 60 }, data: {}, inputs: [{ id: 'a', type: 'number' }, { id: 'b', type: 'number' }], outputs: [{ id: 'value', type: 'number' }] },
      { id: 'out', type: 'output_number', position: { x: 480, y: 60 }, data: {}, inputs: [{ id: 'value', label: '返回值', type: 'number' }], outputs: [], locked: true },
    ],
    connections: [
      { fromNode: 'per', fromPort: 'value', toNode: 'mul', toPort: 'a' },
      { fromNode: 'level', fromPort: 'value', toNode: 'mul', toPort: 'b' },
      { fromNode: 'mul', fromPort: 'value', toNode: 'out', toPort: 'value' },
    ],
    blackboard: {},
  }),
};

const records = {
  attributes: [
    { attribute_id: 'Attack', name: '攻击力', description: '', mode: 'Computed', default_base_value: 100, channels: { flat: {}, pct_add: {}, mul: {} }, calc_graph_id: STANDARD_STAT_GRAPH_ID },
    { attribute_id: 'MaxHealth', name: '最大生命', description: '', mode: 'Computed', default_base_value: 200, channels: STANDARD_CHANNELS, calc_graph_id: STANDARD_STAT_GRAPH_ID },
    { attribute_id: 'Health', name: '生命值', description: '', mode: 'Direct', default_base_value: 200, constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' } }, events: { on_change: 'Event.Attr.HealthChanged' } },
  ],
  dataGraphs: [perLevel],
  modifierDefinitions: [
    { modifier_name: 'PerLevelAttack', description: '', target_attribute_id: 'Attack', channel: 'flat', eval_mode: 'Live', source_kind: 'graph', magnitude_graph_id: 'Mod.Graph.PerLevel', is_active: true },
    { modifier_name: 'Retired', description: '', target_attribute_id: 'Attack', channel: 'flat', eval_mode: 'Snapshot', source_kind: 'const', const_value: 9, is_active: false },
  ],
  effects: [
    { effect_id: 'Effect.Hit', presetType: 'InstantDamage', lifetime: 'Instant', participatesInResponse: false, writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -30 } }], modifier_refs: [], configParams: {}, grantedTags: [], duration: null, stack: null, expireCondition: null },
    { effect_id: 'Effect.Fury', presetType: 'Buff', lifetime: 'After', participatesInResponse: false, duration: { durationTicks: 2, periodTicks: 0, clockId: 'FixedFrame' }, stack: { limit: 2, policy: 'KeepDuration', overflowPolicy: 'RejectNew' }, writes: [], modifier_refs: ['PerLevelAttack'], configParams: { per_level: { type: 'Float', value: 5 } }, grantedTags: [{ tag: 'Status.Slow', formula: 'Linear', amount: 1 }] },
    { effect_id: 'Effect.NoDuration', presetType: 'Buff', lifetime: 'After', participatesInResponse: false, duration: null, writes: [], modifier_refs: [], grantedTags: [] },
  ],
};

const inputs = {
  base: { Health: 200 },
  tags: { 'Level.LevelUp': 3 },
  ticks: 1,
  applications: [
    { key: 'hit', kind: 'effect', id: 'Effect.Hit', times: 1, atTick: 0 },
    { key: 'fury', kind: 'effect', id: 'Effect.Fury', times: 3, atTick: 0 },
    { key: 'broken', kind: 'effect', id: 'Effect.NoDuration', times: 1, atTick: 0 },
    { key: 'alone', kind: 'modifier', id: 'PerLevelAttack', times: 2, atTick: 0, config: { per_level: 1 } },
    { key: 'retired', kind: 'modifier', id: 'Retired', times: 1, atTick: 0 },
  ],
};

test('沙盘：施加效果、叠层被拒、单独挂修饰器、授予标签，每一行的结果和错误都各自回报', () => {
  const run = runGasSandbox(records, inputs);
  assert.equal(run.ok, true, messages(run.issues));
  const value = (id) => run.rows.find((row) => row.attribute_id === id).current;
  assert.equal(value('Health'), 170, 'Instant 伤害扣 30');
  assert.equal(value('Attack'), 118, '100 + 狂怒 5×3 级 + 单独挂的 1×3 级');
  const byKey = Object.fromEntries(run.applications.map((entry) => [entry.row.key, entry]));
  assert.deepEqual(byKey.fury.results, ['accepted', 'accepted', 'rejected'], '上限 2 层，第三次被 RejectNew 拒绝');
  assert.match(messages(byKey.broken.issues), /duration: After 效果必须带 duration/);
  assert.match(messages(byKey.retired.issues), /已停用/);
  const fury = run.activeEffects.find((effect) => effect.id === 'Effect.Fury');
  assert.equal(fury.stacks, 2);
  assert.equal(fury.remainingTicks, 2, '剩余拍数 = 距到期还有几拍：施加当拍结算后是 2');
  assert.deepEqual(fury.grantedTags, ['Status.Slow']);
  assert.equal(run.activeEffects.find((effect) => effect.id === 'Sandbox.Modifier.PerLevelAttack').stacks, 2);
  assert.deepEqual(run.events.map((event) => [event.tick, event.attr, event.oldVal, event.newVal, event.eventTag]), [[0, 'Health', 200, 170, 'Event.Attr.HealthChanged']]);
});

test('沙盘：拍数走过持续时间后效果到期，标签计数和通道贡献一起回退', () => {
  // 持续 2 拍的增益：施加当拍算第 1 次，参与 2 次结算；推进到第 3 拍的结算时到期（和引擎一样）
  const run = runGasSandbox(records, { ...inputs, ticks: 3, applications: inputs.applications.filter((row) => ['fury', 'alone'].includes(row.key)) });
  assert.equal(run.ok, true, messages(run.issues));
  assert.equal(run.activeEffects.some((effect) => effect.id === 'Effect.Fury'), false, '2 拍的增益参与 2 次结算后到期');
  assert.equal(run.activeEffects.find((effect) => effect.id === 'Sandbox.Modifier.PerLevelAttack').stacks, 2, '无限期的沙盘修饰器还在');
  assert.equal(run.rows.find((row) => row.attribute_id === 'Attack').current, 103);
  const stillOn = runGasSandbox(records, { ...inputs, ticks: 2, applications: inputs.applications.filter((row) => ['fury', 'alone'].includes(row.key)) });
  assert.equal(stillOn.activeEffects.find((effect) => effect.id === 'Effect.Fury')?.remainingTicks, 1, '推进 2 拍：2 次结算都参与了，距到期还有 1 拍');
  assert.equal(stillOn.rows.find((row) => row.attribute_id === 'Attack').current, 118);
});

test('沙盘：整包不合法时失败关闭，问题原样列出；工具函数认两种图格式', () => {
  const broken = runGasSandbox({ ...records, attributes: [{ attribute_id: 'Attack', channels: { flat: {} }, calc_graph_id: 'Mod.Graph.PerLevel' }] }, { ticks: 0 });
  assert.equal(broken.ok, false);
  assert.match(messages(broken.issues), /mode/);
  assert.equal(runGasSandbox({ attributes: [], dataGraphs: [] }).empty, true);
  assert.deepEqual(mergeConfigParams({ ratio: { type: 'Int', value: 1 } }, { ratio: '4', extra: 2, skip: '' }), { ratio: { type: 'Int', value: 4 }, extra: { type: 'Float', value: 2 } });
  assert.deepEqual(configKeysOfGraph(perLevel), ['per_level']);
  assert.deepEqual(configKeysOfGraph({ nodes: [{ id: 'k', op: 'LoadConfigFloat', configKey: 'base' }, { id: 'x', op: 'ConstFloat', floatValue: 1 }], controlEdges: [], valueEdges: [] }), ['base']);
});
