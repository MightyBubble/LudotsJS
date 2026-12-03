import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions, describeSchema, MODE_COMPUTED, MODE_DIRECT } from './definitions.js';
import { ContractError } from './errors.js';
import { f32 } from './float32.js';

const edge = (from, to, toPort) => ({ from, to, toPort });
const next = (from, to) => ({ from, fromPort: 'next', to });
const branch = (from, port, to) => ({ from, fromPort: port, to });

const standardStat = {
  id: 'Graph.Formula.StandardStat',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' },
    { id: 'flat', op: 'LoadChannelSum', channel: 'flat' },
    { id: 'add', op: 'AddFloat' },
    { id: 'pct', op: 'LoadChannelSum', channel: 'pct_add' },
    { id: 'one', op: 'ConstFloat', floatValue: 1 },
    { id: 'pctTotal', op: 'AddFloat' },
    { id: 'mul', op: 'LoadChannelProduct', channel: 'mul' },
    { id: 'scaled', op: 'MulFloat' },
    { id: 'result', op: 'MulFloat' },
  ],
  valueEdges: [
    edge('base', 'add', 'a'), edge('flat', 'add', 'b'),
    edge('pct', 'pctTotal', 'a'), edge('one', 'pctTotal', 'b'),
    edge('add', 'scaled', 'a'), edge('pctTotal', 'scaled', 'b'),
    edge('scaled', 'result', 'a'), edge('mul', 'result', 'b'),
  ],
};

const attackFromStrength = {
  id: 'Graph.Formula.AttackFromStrength',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'str', op: 'LoadSelfAttribute', attribute: 'Strength' },
    { id: 'two', op: 'ConstFloat', floatValue: 2 }, { id: 'strX2', op: 'MulFloat' }, { id: 'result', op: 'AddFloat' },
  ],
  valueEdges: [edge('str', 'strX2', 'a'), edge('two', 'strX2', 'b'), edge('base', 'result', 'a'), edge('strX2', 'result', 'b')],
};

const crossedToZero = {
  id: 'Graph.Validation.CrossedToZero', kind: 'Validation',
  nodes: [
    { id: 'old', op: 'LoadTriggerOldValue' }, { id: 'new', op: 'LoadTriggerNewValue' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'oldPos', op: 'CompareGtFloat' }, { id: 'newNonPos', op: 'CompareLteFloat' }, { id: 'both', op: 'AndBool' },
  ],
  valueEdges: [
    edge('old', 'oldPos', 'a'), edge('zero', 'oldPos', 'b'), edge('new', 'newNonPos', 'a'),
    edge('zero', 'newNonPos', 'b'), edge('oldPos', 'both', 'a'), edge('newNonPos', 'both', 'b'),
  ],
};

const undyingClamp = {
  id: 'Graph.Formula.UndyingClamp', entry: 'undying',
  nodes: [
    { id: 'undying', op: 'GetSelfTagCount', tag: 'Status.Undying' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' }, { id: 'proposed', op: 'LoadProposedValue' }, { id: 'one', op: 'ConstFloat', floatValue: 1 },
    { id: 'floored', op: 'MaxFloat' }, { id: 'br', op: 'BranchBool' }, { id: 'retFloor', op: 'HaltReturnFloat' }, { id: 'retRaw', op: 'HaltReturnFloat' },
  ],
  controlEdges: [
    next('undying', 'zero'), next('zero', 'has'), next('has', 'proposed'), next('proposed', 'one'),
    next('one', 'floored'), next('floored', 'br'), branch('br', 'true', 'retFloor'), branch('br', 'false', 'retRaw'),
  ],
  valueEdges: [
    edge('undying', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'),
    edge('proposed', 'floored', 'a'), edge('one', 'floored', 'b'), edge('floored', 'retFloor', 'value'), edge('proposed', 'retRaw', 'value'),
  ],
};

const graphs = {
  [standardStat.id]: standardStat,
  [attackFromStrength.id]: attackFromStrength,
  [crossedToZero.id]: crossedToZero,
  [undyingClamp.id]: undyingClamp,
};

const rpgTable = {
  Health: {
    mode: 'Direct',
    constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' }, clampGraph: 'Graph.Formula.UndyingClamp' },
    events: { onChange: 'Event.Attr.HealthChanged', rules: { Fatal: { conditionGraph: 'Graph.Validation.CrossedToZero', eventTag: 'Event.Unit.Fatal' } } },
  },
  MaxHealth: {
    mode: 'Computed',
    channels: { flat: {}, pct_add: {}, mul: {} },
    calcGraph: 'Graph.Formula.StandardStat',
  },
  AttackPower: {
    mode: 'Computed',
    channels: { flat: {}, pct_add: {}, mul: {} },
    calcGraph: 'Graph.Formula.StandardStat',
    variants: { Warrior: 'Graph.Formula.AttackFromStrength' },
  },
  Strength: { mode: 'Computed', channels: { flat: {}, pct_add: {}, mul: {} }, calcGraph: 'Graph.Formula.StandardStat' },
  Mana: null,
};

test('合法的定义表编译成 schema', () => {
  const schema = compileDefinitions(rpgTable, graphs);
  assert.deepEqual(schema.names, ['AttackPower', 'Health', 'MaxHealth', 'Strength']);
  assert.deepEqual([...schema.modes], [MODE_COMPUTED, MODE_DIRECT, MODE_COMPUTED, MODE_COMPUTED]);
  assert.deepEqual(schema.channelNames[0], ['flat', 'pct_add', 'mul']);
  assert.equal(schema.channelNames[3].length, 3);
  assert.equal(schema.maxChannels, 3);
  assert.equal(schema.calc[0].graphId, 'Graph.Formula.StandardStat');
  assert.deepEqual([...schema.variants[0].keys()], ['Warrior']);
  assert.deepEqual(schema.tags.paths, ['Status.Undying']);
  assert.deepEqual(schema.eventTags, ['Event.Attr.HealthChanged', 'Event.Unit.Fatal']);
});

test('被读的属性排在读它的属性前面', () => {
  const schema = compileDefinitions(rpgTable, graphs);
  const order = [...schema.topoOrder].map((id) => schema.names[id]);
  const indexOf = (name) => order.indexOf(name);
  assert.ok(indexOf('Strength') < indexOf('AttackPower'), order.join(' → '));
  assert.ok(indexOf('MaxHealth') < indexOf('Health'), order.join(' → '));
  assert.deepEqual([...schema.attrDeps[0]], [schema.ids.get('Strength')]);
  assert.deepEqual([...schema.attrDeps[1]], [schema.ids.get('MaxHealth')]);
  assert.deepEqual([...schema.attrConsumers[schema.ids.get('Strength')]], [schema.ids.get('AttackPower')]);
  assert.deepEqual([...schema.tags.consumers[0]], [schema.ids.get('Health')]);
});

test('值为 null 的属性被跳过', () => {
  const schema = compileDefinitions(rpgTable, graphs);
  assert.equal(schema.ids.has('Mana'), false);
  assert.equal(schema.count, 4);
});

test('规则参数按名字排序后编成 float32 表', () => {
  const table = {
    Health: { mode: 'Direct', events: { rules: { Low: { conditionGraph: 'Graph.Validation.CrossedToZero', eventTag: 'E.Low', params: { ratio: 0.3, floor: 1 } } } } },
  };
  const schema = compileDefinitions(table, graphs);
  const rule = schema.events[0].rules[0];
  assert.equal(rule.eventTag, 'E.Low');
  assert.deepEqual([...rule.params], [f32(1), f32(0.3)]);
});

test('describeSchema 给出可读摘要', () => {
  const summary = describeSchema(compileDefinitions(rpgTable, graphs));
  const health = summary.attributes.find((a) => a.name === 'Health');
  assert.equal(health.mode, 'Direct');
  assert.deepEqual(health.reads, ['MaxHealth']);
  assert.deepEqual(health.tags, ['Status.Undying']);
  assert.deepEqual(health.rules, ['Fatal']);
  assert.ok(summary.topoOrder.indexOf('Strength') < summary.topoOrder.indexOf('AttackPower'));
});

const failures = (table, customGraphs = graphs) => {
  try {
    compileDefinitions(table, customGraphs);
  } catch (error) {
    assert.ok(error instanceof ContractError, '应当抛 ContractError');
    return error.issues.map((i) => `${i.field_path}: ${i.message}`).join('\n');
  }
  assert.fail('应当抛 ContractError');
  return '';
};

test('形状错误被拒绝', () => {
  assert.match(failures({ A: { mode: 'Computed' } }), /calcGraph: Computed 属性必须绑定 calcGraph/);
  assert.match(failures({ A: { mode: 'Direct', channels: { flat: {} } } }), /Direct 属性不能有 channels/);
  assert.match(failures({ A: { mode: 'Direct', calcGraph: 'Graph.Formula.StandardStat' } }), /Direct 属性不能有 calcGraph/);
  assert.match(failures({ A: { mode: 'Weird' } }), /mode 必须是 Computed 或 Direct/);
  assert.match(failures({ A: { mode: 'Direct', bonus: 1 } }), /未知字段 bonus/);
  assert.match(failures({ A: { mode: 'Direct', constraints: { lo: { const: 0 } } } }), /未知字段 lo/);
  assert.match(failures({ A: { mode: 'Direct', constraints: { min: { const: 0 }, max: { attribute: 'A' } } } }), /上下限不能绑到属性自己/);
  assert.match(failures({ A: { mode: 'Direct', constraints: { min: { const: 0, attribute: 'B' } } } }), /恰好是 const 或 attribute 之一/);
  assert.match(failures({ A: { mode: 'Direct', constraints: { max: { attribute: 'NoSuch' } } } }), /上限绑定的属性不存在：NoSuch/);
  assert.match(failures({ A: { mode: 'Direct', events: { rules: { R: { conditionGraph: 'Graph.Validation.CrossedToZero' } } } } }), /规则缺少 eventTag/);
  assert.match(failures({ A: { mode: 'Direct', events: { onChange: 'E.X', rules: { R: { conditionGraph: 'Graph.Missing', eventTag: 'E.Y' } } } } }), /找不到图「Graph.Missing」/);
});

test('元数据字段：合法值放行，类型错误被拒绝', () => {
  const schema = compileDefinitions({ A: { name: '攻击力', description: '物理攻击', defaultBaseValue: 100, mode: 'Direct' } }, graphs);
  assert.equal(schema.names[0], 'A');
  assert.match(failures({ A: { mode: 'Direct', name: '   ' } }), /attributes\.A\.name: name 必须是非空字符串/);
  assert.match(failures({ A: { mode: 'Direct', name: 42 } }), /name 必须是非空字符串/);
  assert.match(failures({ A: { mode: 'Direct', description: 7 } }), /description 必须是字符串/);
  assert.match(failures({ A: { mode: 'Direct', defaultBaseValue: '100' } }), /defaultBaseValue 必须是有限数值/);
  assert.match(failures({ A: { mode: 'Direct', defaultBaseValue: Number.NaN } }), /defaultBaseValue 必须是有限数值/);
});

test('公式读了未声明的通道，问题路径指向具体节点', () => {
  const message = failures({ A: { mode: 'Computed', calcGraph: 'Graph.Formula.StandardStat' } });
  assert.match(message, /attributes\.A\.calcGraph → flat\.channel: 无法解析 channel/);
});

test('依赖成环被拒绝并点名路径', () => {
  const readsB = { ...attackFromStrength, id: 'G.readsB', nodes: attackFromStrength.nodes.map((n) => (n.op === 'LoadSelfAttribute' ? { ...n, attribute: 'B' } : n)) };
  const readsA = { ...attackFromStrength, id: 'G.readsA', nodes: attackFromStrength.nodes.map((n) => (n.op === 'LoadSelfAttribute' ? { ...n, attribute: 'A' } : n)) };
  const table = { A: { mode: 'Computed', calcGraph: 'G.readsB' }, B: { mode: 'Computed', calcGraph: 'G.readsA' } };
  assert.throws(() => compileDefinitions(table, { 'G.readsB': readsB, 'G.readsA': readsA }), (error) => {
    assert.equal(error.code, 'GAS.ATTRIBUTES.ERR.DependencyCycle');
    assert.match(error.message, /A → B → A|B → A → B/);
    return true;
  });
});

test('属性读自己被拒绝', () => {
  const selfRead = { ...attackFromStrength, id: 'G.self', nodes: attackFromStrength.nodes.map((n) => (n.op === 'LoadSelfAttribute' ? { ...n, attribute: 'A' } : n)) };
  assert.match(failures({ A: { mode: 'Computed', calcGraph: 'G.self' } }, { 'G.self': selfRead }), /属性 A 依赖它自己/);
});

test('约束绑定的属性参与成环检测', () => {
  // Health 的上限绑到 MaxHealth，而 MaxHealth 的公式反过来读 Health。
  const readsHealth = { ...attackFromStrength, id: 'G.readsHealth', nodes: attackFromStrength.nodes.map((n) => (n.op === 'LoadSelfAttribute' ? { ...n, attribute: 'Health' } : n)) };
  const table = {
    Health: { mode: 'Direct', constraints: { max: { attribute: 'MaxHealth' } } },
    MaxHealth: { mode: 'Computed', calcGraph: 'G.readsHealth' },
  };
  assert.throws(() => compileDefinitions(table, { 'G.readsHealth': readsHealth }), (error) => {
    assert.equal(error.code, 'GAS.ATTRIBUTES.ERR.DependencyCycle');
    return true;
  });
});
