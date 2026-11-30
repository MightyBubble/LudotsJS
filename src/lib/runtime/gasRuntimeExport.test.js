import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGasRuntimeFiles } from './gasRuntimeExport.js';
import { importEngineAttributeConstraints, importLegacyAttributeRecords, importEngineEffects, importGasRuntimeFiles } from './gasRuntimeImport.js';
import { toEngineGraph } from './graphAdapter.js';
import { compileDefinitions } from '../gas/definitions.js';
import { createWorld, spawnEntity, initBase, addContribution, setVariant, recomputeDirty, readCurrent } from '../gas/aggregator.js';
import { STANDARD_STAT_GRAPH_ID, STRONGEST_SLOW_GRAPH_ID, CROSSED_TO_ZERO_GRAPH_ID } from './coreGraphs.js';

const CHANNELS = { flat: {}, pct_add: {}, mul: {} };
const edge = (from, to, toPort) => ({ from, to, toPort });
const next = (from, to) => ({ from, fromPort: 'next', to });
const branch = (from, port, to) => ({ from, fromPort: port, to });

// 画布格式：编辑器里画的节点和连线，没有控制边，也没有画输出节点。
const canvasAttack = {
  graph_id: 'ModA.Graph.AttackFromStrength',
  graph_definition: {
    nodes: [
      { id: 'base', type: 'LoadAttrBase', position: { x: 0, y: 0 } },
      { id: 'str', type: 'LoadSelfAttribute', data: { attribute: 'Strength' }, position: { x: 0, y: 100 } },
      { id: 'two', type: 'number', data: { value: 2 }, position: { x: 100, y: 0 } },
      { id: 'mul', type: 'multiply', position: { x: 200, y: 0 } },
      { id: 'add', type: 'add', position: { x: 300, y: 0 } },
    ],
    connections: [
      { fromNode: 'base', fromPort: 'value', toNode: 'add', toPort: 'a' },
      { fromNode: 'str', fromPort: 'value', toNode: 'mul', toPort: 'a' },
      { fromNode: 'two', fromPort: 'value', toNode: 'mul', toPort: 'b' },
      { fromNode: 'mul', fromPort: 'value', toNode: 'add', toPort: 'b' },
    ],
    blackboard: {},
  },
};

// 画布格式里遗留的黑板输入节点，转不了。
const canvasBlackboard = {
  graph_id: 'ModA.Graph.Legacy',
  graph_definition: {
    nodes: [
      { id: 'a', type: 'blackboard_get', data: { key: 'base_ad' } },
      { id: 'b', type: 'number', data: { value: 2 } },
      { id: 'c', type: 'add' },
      { id: 'out', type: 'output_number' },
    ],
    connections: [
      { fromNode: 'a', toNode: 'c', toPort: 'a' },
      { fromNode: 'b', toNode: 'c', toPort: 'b' },
      { fromNode: 'c', toNode: 'out', toPort: 'in' },
    ],
  },
};

const perStack = {
  id: 'ModA.Graph.PerStack', kind: 'Formula', entry: 'count',
  nodes: [
    { id: 'count', op: 'GetSelfTagCount', tag: 'Status.Active' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'ten', op: 'ConstFloat', floatValue: 10 }, { id: 'has', op: 'CompareGtFloat' }, { id: 'stack', op: 'LoadEffectStack' },
    { id: 'scaled', op: 'MulFloat' }, { id: 'br', op: 'BranchBool' }, { id: 'ret', op: 'HaltReturnFloat' }, { id: 'skip', op: 'HaltSkip' },
  ],
  controlEdges: [
    next('count', 'zero'), next('zero', 'ten'), next('ten', 'has'), next('has', 'stack'), next('stack', 'scaled'),
    next('scaled', 'br'), branch('br', 'true', 'ret'), branch('br', 'false', 'skip'),
  ],
  valueEdges: [
    edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('stack', 'scaled', 'a'), edge('ten', 'scaled', 'b'),
    edge('has', 'br', 'condition'), edge('scaled', 'ret', 'value'),
  ],
};

const attributes = {
  AttackPower: { mode: 'Computed', channels: CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID, variants: { Warrior: 'ModA.Graph.AttackFromStrength' }, description: '攻击力' },
  Health: {
    mode: 'Direct',
    constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' } },
    events: { onChange: 'Event.Attr.HealthChanged', rules: { Fatal: { conditionGraph: CROSSED_TO_ZERO_GRAPH_ID, eventTag: 'Event.Unit.Fatal' } } },
  },
  MaxHealth: { mode: 'Computed', channels: CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
  MoveSpeed: { mode: 'Computed', channels: { slow: {} }, calcGraph: STRONGEST_SLOW_GRAPH_ID },
  Strength: { mode: 'Computed', channels: CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID },
};
const graphs = [canvasAttack, { graph_id: perStack.id, kind: 'Formula', graph_definition: JSON.stringify(perStack) }];
const effects = [
  { effect_id: 'Effect.Hit', presetType: 'InstantDamage', lifetime: 'Instant', participatesInResponse: true, modifiers: [{ attribute: 'Health', op: 'Add', value: -50 }] },
  { effect_id: 'Effect.MaxUp', presetType: 'Buff', lifetime: 'After', duration: { durationTicks: 90 }, participatesInResponse: false, modifiers: [{ attribute: 'MaxHealth', op: 'Add', value: 50 }] },
  {
    effect_id: 'Effect.Frost', presetType: 'Buff', lifetime: 'Infinite', participatesInResponse: false,
    writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -1 } }],
    modifiers: [
      { attribute: 'MoveSpeed', channel: 'slow', source: { const: 0.3 } },
      { attribute: 'AttackPower', channel: 'flat', source: { graph: 'ModA.Graph.PerStack', eval: 'Live' } },
    ],
  },
];

const messages = (result) => result.issues.map((item) => `${item.field_path}: ${item.message}`).join('\n');

test('导出整包：属性、图、效果三份文件', () => {
  const result = buildGasRuntimeFiles({ attributes, graphs, effects });
  assert.equal(result.blocked, false, messages(result));
  const { files } = result;
  assert.deepEqual(Object.keys(files), ['GAS/attributes.json', 'GAS/graphs.json', 'GAS/effects.json']);

  assert.deepEqual(Object.keys(files['GAS/attributes.json']), ['AttackPower', 'Health', 'MaxHealth', 'MoveSpeed', 'Strength']);
  assert.equal('description' in files['GAS/attributes.json'].AttackPower, false, '编辑器用的 description 不进引擎文件');

  assert.deepEqual(files['GAS/graphs.json'].map((graph) => graph.id), [
    STANDARD_STAT_GRAPH_ID, STRONGEST_SLOW_GRAPH_ID, CROSSED_TO_ZERO_GRAPH_ID, 'ModA.Graph.AttackFromStrength', 'ModA.Graph.PerStack',
  ]);

  const [frost, hit, maxUp] = files['GAS/effects.json'];
  assert.deepEqual(hit.writes, [{ attribute: 'Health', op: 'AddCurrent', source: { const: -50 } }]);
  assert.equal('modifiers' in hit, false);
  assert.deepEqual(maxUp.modifiers, [{ attribute: 'MaxHealth', channel: 'flat', source: { const: 50 } }]);
  assert.deepEqual(frost.writes, effects[2].writes);
  // eval 在修改器这一层，不在 source 里；输入里写在了 source 内也会被归一。
  assert.deepEqual(frost.modifiers, [
    { attribute: 'MoveSpeed', channel: 'slow', source: { const: 0.3 } },
    { attribute: 'AttackPower', channel: 'flat', source: { graph: 'ModA.Graph.PerStack' }, eval: 'Live' },
  ]);

  assert.deepEqual(result.summary, { attributes: 5, computed: 4, direct: 1, graphs: 5, coreGraphs: 3, effects: 3, writes: 2, modifiers: 3 });
  const planned = result.extensionOps.map((entry) => entry.name);
  assert.ok(planned.includes('LoadChannelSum') && planned.includes('LoadTriggerOldValue'));
  assert.ok(!planned.includes('ConstFloat') && !planned.includes('AddFloat'), '引擎已有的 op 不该出现在合同扩展清单里');
});

test('导出的三份文件能被直接装载并跑出正确结果', () => {
  const { files } = buildGasRuntimeFiles({ attributes, graphs, effects });
  const graphById = Object.fromEntries(files['GAS/graphs.json'].map((graph) => [graph.id, graph]));
  const schema = compileDefinitions(files['GAS/attributes.json'], graphById, { magnitudeGraphIds: ['ModA.Graph.PerStack'] });
  const world = createWorld(schema, 2);
  const e = 0;
  spawnEntity(world, e);
  initBase(world, e, [60, 100, 100, 300, 5]);
  setVariant(world, e, schema.ids.get('AttackPower'), 'Warrior');
  addContribution(world, e, schema.ids.get('MoveSpeed'), 0, 0.3);
  recomputeDirty(world, true);
  assert.equal(readCurrent(world, e, schema.ids.get('AttackPower')), 70);
  assert.equal(readCurrent(world, e, schema.ids.get('MoveSpeed')), 210);
});

test('导出结果是确定的：同样的输入两次导出逐字节相同', () => {
  const first = JSON.stringify(buildGasRuntimeFiles({ attributes, graphs, effects }).files);
  const second = JSON.stringify(buildGasRuntimeFiles({ effects, graphs, attributes }).files);
  assert.equal(first, second);
});

const blocked = (overrides) => {
  const result = buildGasRuntimeFiles({ attributes, graphs, effects, ...overrides });
  assert.equal(result.blocked, true, '应当阻断导出');
  assert.equal(result.files, null);
  return messages(result);
};

test('这些问题会阻断导出', () => {
  assert.match(blocked({ attributes: { A: { mode: 'Computed' } }, graphs: [], effects: [] }), /Computed 属性必须绑定 calcGraph/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'After', modifiers: [{ attribute: 'Health', op: 'Add', value: 5 }] }] }), /持续修改器只能指向 Computed 属性/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'After', modifiers: [{ attribute: 'MoveSpeed', op: 'Add', value: 5 }] }] }), /没有声明通道/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'Instant', modifiers: [{ attribute: 'Health', op: 'Multiply', value: 0.5 }] }] }), /即时效果的 Multiply/);
  assert.match(blocked({ graphs: [canvasBlackboard], attributes: { A: { mode: 'Computed', calcGraph: 'ModA.Graph.Legacy' } }, effects: [] }), /类型 blackboard_get 无法转成引擎 op/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'Infinite', modifiers: [{ attribute: 'MoveSpeed', channel: 'slow', source: { graph: 'ModA.Graph.PerStack' } }] }] }), /图幅度必须声明 eval/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'Instant', writes: [{ attribute: 'AttackPower', op: 'AddCurrent', source: { const: 1 } }] }] }), /AddCurrent 只能用于 Direct 属性/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'Instant', modifiers: [{ attribute: 'MoveSpeed', channel: 'slow', source: { const: 0.1 } }] }] }), /Instant 效果不能挂持续的通道修改器/);
  assert.match(blocked({ effects: [{ effect_id: 'E', lifetime: 'Instant', writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: 1, configKey: 'x' } }] }] }), /source 必须恰好是 const、configKey、graph 之一/);
});

test('画布格式：没有输出节点时自动补返回节点，UI 字段不进引擎文件', () => {
  const { graph, issues } = toEngineGraph(canvasAttack);
  assert.deepEqual(issues, []);
  assert.equal(graph.kind, 'Formula');
  assert.equal(graph.entry, 'base');
  assert.deepEqual(graph.nodes.at(-1), { id: '__return', op: 'HaltReturnFloat' });
  assert.deepEqual(graph.controlEdges.at(-1), { from: 'add', fromPort: 'next', to: '__return' });
  assert.ok(graph.nodes.every((node) => !('position' in node) && !('type' in node) && !('data' in node)));
});

test('画布格式：画了输出节点就用它', () => {
  const record = {
    graph_id: 'G.rule', usage: 'validation',
    graph_definition: {
      nodes: [
        { id: 'a', type: 'number', data: { value: 1 } }, { id: 'b', type: 'number', data: { value: 2 } },
        { id: 'c', type: 'compare_greater' }, { id: 'out', type: 'output_boolean' },
      ],
      connections: [{ fromNode: 'a', toNode: 'c', toPort: 'a' }, { fromNode: 'b', toNode: 'c', toPort: 'b' }, { fromNode: 'c', toNode: 'out', toPort: 'in' }],
    },
  };
  const { graph, issues } = toEngineGraph(record);
  assert.deepEqual(issues, []);
  assert.equal(graph.kind, 'Validation');
  assert.deepEqual(graph.nodes.at(-1), { id: 'out', op: 'HaltReturnBool' });
  assert.equal(graph.nodes[2].op, 'CompareGtFloat');
});

test('画布格式：黑板输入节点转不了，报告出来而不是猜', () => {
  const { graph, issues } = toEngineGraph(canvasBlackboard);
  assert.equal(graph, null);
  assert.match(issues[0].message, /blackboard_get/);
  assert.match(issues[0].fix, /LoadChannelSum/);
});

test('线性格式：next 和 inputs 转成控制边和值边', () => {
  const { graph, issues } = toEngineGraph({
    graph_id: 'G.linear',
    graph_definition: {
      entry: 'a',
      nodes: [
        { id: 'a', op: 'ConstFloat', floatValue: 2, next: 'b' },
        { id: 'b', op: 'ConstFloat', floatValue: 3, next: 'c' },
        { id: 'c', op: 'MulFloat', inputs: ['a', 'b'], next: 'r' },
        { id: 'r', op: 'HaltReturnFloat', inputs: ['c'] },
      ],
      outputs: [],
    },
  });
  assert.deepEqual(issues, []);
  assert.deepEqual(graph.valueEdges, [edge('a', 'c', 'a'), edge('b', 'c', 'b'), edge('c', 'r', 'value')]);
  assert.equal(graph.controlEdges.length, 3);
});

test('引擎格式：别名归一，多余字段提示后丢弃', () => {
  const { graph, issues } = toEngineGraph({
    graph_id: 'G.engine',
    graph_definition: { entry: 'a', nodes: [{ id: 'a', op: 'number', floatValue: 1, note: '给作者看的' }, { id: 'r', op: 'HaltReturnFloat' }], controlEdges: [next('a', 'r')], valueEdges: [edge('a', 'r', 'value')] },
  });
  assert.equal(graph.nodes[0].op, 'ConstFloat');
  assert.equal('note' in graph.nodes[0], false);
  assert.equal(issues[0].severity, 'info');
  assert.match(issues[0].message, /note/);
});

test('导入引擎的约束表：clampToBase 拆成两个属性，其余按计算型导入', () => {
  const { definitions, issues } = importEngineAttributeConstraints({
    Health: { clampToBase: true, min: 0 },
    Armor: { min: 0, max: 999 },
    Mana: null,
    Weird: { lo: 1 },
  });
  assert.deepEqual(definitions.Health, { mode: 'Direct', constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' } } });
  assert.deepEqual(definitions.MaxHealth, { mode: 'Computed', channels: CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID, constraints: undefined });
  assert.deepEqual(definitions.Armor, { mode: 'Computed', channels: CHANNELS, calcGraph: STANDARD_STAT_GRAPH_ID, constraints: { min: { const: 0 }, max: { const: 999 } } });
  assert.equal('Mana' in definitions, false);
  assert.equal('Weird' in definitions, false);
  assert.ok(issues.some((item) => item.severity === 'error' && item.message.includes('lo')));
  assert.ok(issues.some((item) => item.severity === 'info' && item.message.includes('clampToBase')));
  // 导入结果可以直接导出成引擎文件。
  const result = buildGasRuntimeFiles({ attributes: definitions });
  assert.equal(result.blocked, false, messages(result));
});

test('导入 LudotsJS 旧模型的属性记录', () => {
  const { definitions, issues } = importLegacyAttributeRecords([
    {
      attribute_id: 'attack_damage',
      keys: [{ name: 'base_ad', type: 'value' }, { name: 'bonus_ad', type: 'array' }, { name: 'total_ad', type: 'value' }],
      input_mappings: { base_ad: 'base_ad', bonus_ad: 'bonus_ad' },
      final_calculation_data_graph_id: 'attack_damage_calc',
      default_base_value: 60,
      clamp_config: { enabled: true, min_value: 0, max_key: 'total_ad' },
      recovery_config: { enabled: true },
    },
    { attribute_id: 'attack_damage', keys: [], final_calculation_data_graph_id: 'x' },
    { attribute_id: 'health', keys: [] },
  ]);
  assert.deepEqual(definitions.attack_damage, { mode: 'Computed', channels: { bonus_ad: {} }, calcGraph: 'attack_damage_calc', constraints: { min: { const: 0 } } });
  assert.ok(issues.some((item) => item.severity === 'warning' && item.message.includes('total_ad') && item.message.includes('单值键')));
  assert.ok(issues.some((item) => item.severity === 'warning' && item.message.includes('绑在键上')));
  assert.ok(issues.some((item) => item.severity === 'info' && item.message.includes('恢复行为')));
  assert.ok(issues.some((item) => item.severity === 'info' && item.message.includes('实体初值')));
  assert.ok(issues.some((item) => item.severity === 'error' && item.message.includes('重复')));
  assert.ok(issues.some((item) => item.severity === 'error' && item.message.includes('缺少计算图')));
});

test('导入引擎的旧效果：按目标属性的模式映射', () => {
  const { effects, issues } = importEngineEffects([
    { id: 'E.Hit', lifetime: 'Instant', presetType: 'InstantDamage', modifiers: [{ attribute: 'Health', op: 'Add', value: -50 }] },
    { id: 'E.ArmorUp', lifetime: 'After', modifiers: [{ attribute: 'Armor', op: 'Add', value: 10 }] },
  ], { Health: { mode: 'Direct' }, Armor: { mode: 'Computed', channels: CHANNELS } });
  assert.deepEqual(issues, []);
  assert.deepEqual(effects[0].writes, [{ attribute: 'Health', op: 'AddCurrent', source: { const: -50 } }]);
  assert.equal('modifiers' in effects[0], false);
  assert.deepEqual(effects[1].modifiers, [{ attribute: 'Armor', channel: 'flat', source: { const: 10 } }]);
});

test('往返：导出 → 导入 → 再导出，三份文件完全相同', () => {
  const first = buildGasRuntimeFiles({ attributes, graphs, effects });
  const { package: imported, issues } = importGasRuntimeFiles(first.files);
  assert.deepEqual(issues, []);
  assert.deepEqual(imported.graphs.map((graph) => graph.graph_id), ['ModA.Graph.AttackFromStrength', 'ModA.Graph.PerStack']);
  const second = buildGasRuntimeFiles(imported);
  assert.equal(second.blocked, false, messages(second));
  assert.deepEqual(second.files, first.files);
  assert.deepEqual(second.extensionOps, first.extensionOps);
});

test('往返之后再导入一次仍然相同', () => {
  const files = buildGasRuntimeFiles({ attributes, graphs, effects }).files;
  const once = importGasRuntimeFiles(files).package;
  const twice = importGasRuntimeFiles(buildGasRuntimeFiles(once).files).package;
  assert.deepEqual(twice, once);
});
