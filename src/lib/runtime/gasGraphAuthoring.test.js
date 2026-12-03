import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACT_NODE_SPECS, allowedOpsForUsage, validateContractGraph, contractUsageOf, CONTRACT_OUTPUT_TYPES, GAS_GRAPH_USAGES,
  defaultContractCanvas, returnTypeForUsage, listGraphCandidates,
} from './gasGraphAuthoring.js';
import { VALUE_GRAPH_OPS } from '../gas/formulaCompiler.js';

const port = (from, to, toPort) => ({ fromNode: from, fromPort: 'value', toNode: to, toPort });
const messages = (result) => result.issues.map((i) => `${i.field_path}: ${i.message}（${i.fix}）`).join('\n');

test('节点目录与编译器词表一一对应，端口类型照编译器声明，按用途过滤', () => {
  assert.deepEqual(Object.keys(CONTRACT_NODE_SPECS).sort(), Object.keys(VALUE_GRAPH_OPS).sort());
  for (const [op, spec] of Object.entries(CONTRACT_NODE_SPECS)) {
    assert.deepEqual(spec.inputs.map((i) => i.id), Object.keys(VALUE_GRAPH_OPS[op].inputs), op);
    assert.equal(spec.outputs[0].type, VALUE_GRAPH_OPS[op].out === 'float' ? 'number' : 'boolean', op);
  }
  const calc = allowedOpsForUsage('attribute_calculation');
  assert.ok(calc.includes('LoadAttrBase') && calc.includes('LoadProposedValue') && calc.includes('SelectFloat'));
  assert.ok(!calc.includes('LoadTriggerOldValue') && !calc.includes('LoadEffectStack') && !calc.includes('SkipWhen'));
  const rule = allowedOpsForUsage('validation');
  assert.ok(rule.includes('LoadTriggerOldValue') && rule.includes('LoadConfigFloat') && !rule.includes('LoadAttrBase'));
  const magnitude = allowedOpsForUsage('curve');
  assert.ok(magnitude.includes('LoadEffectStack') && magnitude.includes('SkipWhen') && !magnitude.includes('LoadProposedValue'));

  assert.equal(contractUsageOf({ usage: 'curve' }), 'curve');
  assert.equal(contractUsageOf({ usage: 'general' }), null);
  assert.equal(contractUsageOf({}), null);
  assert.deepEqual([...GAS_GRAPH_USAGES.attribute_calculation], ['calc', 'clamp']);
});

test('画布合同图：没连线的输入用节点上的默认值补常量，校验通过并识别出用途', () => {
  const canvas = {
    id: 'Mod.Graph.HalfOfFlat', usage: 'attribute_calculation', return_type: 'number',
    nodes: [
      { id: 'base', type: 'LoadAttrBase', data: {} },
      { id: 'flat', type: 'LoadChannelSum', data: { channel: 'flat' } },
      { id: 'add', type: 'AddFloat', data: {} },
      { id: 'half', type: 'MulFloat', data: { b: 0.5 } },
      { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {} },
    ],
    connections: [port('base', 'add', 'a'), port('flat', 'add', 'b'), port('add', 'half', 'a'), port('half', 'out', 'value')],
  };
  const context = { attributes: [{ attribute_id: 'Attack', channels: ['flat', 'pct_add'] }], tags: [] };
  const result = validateContractGraph(canvas, context);
  assert.equal(result.ok, true, messages(result));
  assert.equal(result.purpose, 'calc');
  // 跑一遍确认补出来的常量真的生效：(100 + 20) × 0.5 = 60
  const ctx = {
    base: 100, folds: new Float32Array(16), selfCurrent: new Float32Array(1), selfBase: new Float32Array(1), tagCounts: new Uint16Array(0),
    config: new Float32Array(1), proposed: 0, previous: 0, triggerOld: 0, triggerNew: 0, stackCount: 0,
  };
  ctx.folds[0] = 20;
  assert.equal(result.program.run(ctx), 60);
});

test('画布合同图：校验图用 SelectFloat 表达不死钳制，识别为钳制用途', () => {
  const canvas = {
    id: 'Mod.Graph.Undying', usage: 'attribute_calculation', return_type: 'number',
    nodes: [
      { id: 'tags', type: 'GetSelfTagCount', data: { tag: 'Status.Undying' } },
      { id: 'has', type: 'CompareGtFloat', data: { b: 0 } },
      { id: 'one', type: 'ConstFloat', data: { floatValue: 1 } },
      { id: 'proposed', type: 'LoadProposedValue', data: {} },
      { id: 'pick', type: 'SelectFloat', data: {} },
      { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {} },
    ],
    connections: [port('tags', 'has', 'a'), port('has', 'pick', 'condition'), port('one', 'pick', 'a'), port('proposed', 'pick', 'b'), port('pick', 'out', 'value')],
  };
  const result = validateContractGraph(canvas, { attributes: [{ attribute_id: 'Health', channels: [] }], tags: ['Status.Undying'] });
  assert.equal(result.ok, true, messages(result));
  assert.equal(result.purpose, 'clamp');
});

test('合同校验把问题指到具体节点：没声明的通道、类型不匹配、返回类型不对', () => {
  const context = { attributes: [{ attribute_id: 'Attack', channels: ['flat'] }], tags: [] };
  const badChannel = {
    id: 'G.BadChannel', usage: 'attribute_calculation', return_type: 'number',
    nodes: [{ id: 'flat', type: 'LoadChannelSum', data: { channel: 'nope' } }, { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {} }],
    connections: [port('flat', 'out', 'value')],
  };
  const first = validateContractGraph(badChannel, context);
  assert.equal(first.ok, false);
  assert.match(messages(first), /flat\.channel: 无法解析 channel：「nope」/);

  const badType = {
    id: 'G.BadType', usage: 'validation', return_type: 'boolean',
    nodes: [
      { id: 'tags', type: 'GetSelfTagCount', data: { tag: 'Status.Stun' } },
      { id: 'not', type: 'NotBool', data: {} },
      { id: 'out', type: CONTRACT_OUTPUT_TYPES.boolean, data: {} },
    ],
    connections: [port('tags', 'not', 'value'), port('not', 'out', 'value')],
  };
  const second = validateContractGraph(badType, context);
  assert.equal(second.ok, false);
  assert.match(messages(second), /not\.value: 端口 not\.value 需要 bool，接进来的是 float/);

  const badReturn = {
    id: 'G.BadReturn', usage: 'validation', return_type: 'boolean',
    nodes: [{ id: 'tags', type: 'GetSelfTagCount', data: { tag: 'Status.Stun' } }, { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {} }],
    connections: [port('tags', 'out', 'value')],
  };
  const third = validateContractGraph(badReturn, context);
  assert.equal(third.ok, false);
  assert.match(messages(third), /这张图要返回布尔，输出节点却是数值型/);
});

test('空画布与旧黑板节点都被拦下，并给出改法', () => {
  const empty = validateContractGraph({ id: 'E', usage: 'curve', return_type: 'number', nodes: [], connections: [] });
  assert.equal(empty.ok, false);
  assert.match(messages(empty), /画布上没有输出节点/);
  const legacy = {
    id: 'L', usage: 'curve', return_type: 'number',
    nodes: [{ id: 'bb', type: 'blackboard_get', data: { key: 'level' } }, { id: 'output-x', type: CONTRACT_OUTPUT_TYPES.number, data: {}, inputs: [{ id: 'value', type: 'number' }] }],
    connections: [port('bb', 'output-x', 'value')],
  };
  const result = validateContractGraph(legacy);
  assert.equal(result.ok, false);
  assert.match(messages(result), /blackboard_get 不进公式图/);
  assert.equal(result.issues[0].node_id, 'bb');
});

test('出口是显式的：输出节点缺了、多了、类型不对，都指到具体节点', () => {
  const stack = { id: 'stack', type: 'LoadEffectStack', data: {} };
  const out = (type, id = `output-${type}`) => ({ id, type, data: {}, inputs: [{ id: 'value', type: type.endsWith('boolean') ? 'boolean' : 'number' }] });
  const context = { attributes: [], tags: [] };

  assert.match(messages(validateContractGraph({ id: 'A', usage: 'curve', return_type: 'number', nodes: [stack], connections: [] }, context)), /画布上没有输出节点/);

  const mismatch = validateContractGraph({
    id: 'B', usage: 'validation', return_type: 'boolean',
    nodes: [{ id: 'tags', type: 'GetSelfTagCount', data: { tag: 'Status.Stun' } }, out(CONTRACT_OUTPUT_TYPES.number, 'output-wrong')],
    connections: [port('tags', 'output-wrong', 'value')],
  }, context);
  assert.equal(mismatch.ok, false);
  assert.match(messages(mismatch), /这张图要返回布尔，输出节点却是数值型/);
  assert.equal(mismatch.issues[0].node_id, 'output-wrong');

  const declared = validateContractGraph({ id: 'C', usage: 'validation', return_type: 'number', nodes: [out(CONTRACT_OUTPUT_TYPES.number)], connections: [] }, context);
  assert.match(messages(declared), /必须返回布尔，这张图声明的是 number/);

  const twice = validateContractGraph({ id: 'D', usage: 'curve', return_type: 'number', nodes: [stack, out(CONTRACT_OUTPUT_TYPES.number), out(CONTRACT_OUTPUT_TYPES.number, 'output-again')], connections: [] }, context);
  assert.match(messages(twice), /输出节点「output-again」是多出来的/);
  assert.equal(twice.issues[0].node_id, 'output-again');
});

test('校验结果能定位节点；没连到输出的节点只是提醒；新建图的默认画布自带出口', () => {
  const canvas = {
    id: 'Mod.Graph.Level Bonus', usage: 'curve', return_type: 'number',
    nodes: [
      { id: 'stack', type: 'LoadEffectStack', data: {} },
      { id: 'bonus', type: 'MulFloat', data: { b: 3 } },
      { id: 'spare', type: 'ConstFloat', data: { floatValue: 99 } },
      { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {} },
    ],
    connections: [port('stack', 'bonus', 'a'), port('bonus', 'out', 'value')],
  };
  const result = validateContractGraph(canvas);
  // 没连到输出的节点不参与计算：作者以为它算了其实没算，按错误拦下。
  assert.equal(result.ok, false, messages(result));
  assert.deepEqual(result.issues.map((i) => [i.severity, i.node_id, i.message]), [['error', 'spare', '节点 spare 没有连到输出节点，不参与计算']]);

  const fresh = defaultContractCanvas('Mod.Graph.New', 'validation');
  assert.equal(fresh.nodes.length, 1);
  assert.equal(fresh.nodes[0].type, CONTRACT_OUTPUT_TYPES.boolean);
  assert.equal(fresh.nodes[0].inputs[0].type, 'boolean');
  const unWired = validateContractGraph({ id: 'Mod.Graph.New', usage: 'validation', return_type: 'boolean', nodes: fresh.nodes, connections: fresh.connections });
  assert.equal(unWired.ok, false);
  assert.equal(unWired.issues[0].node_id, 'output-output_boolean');
  assert.equal(returnTypeForUsage('attribute_calculation'), 'number');
  assert.equal(returnTypeForUsage('curve'), 'number');
});

test('选图候选：Core 标准图和合同数据图按「此刻能当什么用」分类，编不过的列出来但标成不可选', () => {
  const context = { attributes: [{ attribute_id: 'Attack', channels: ['flat', 'pct_add', 'mul'] }, { attribute_id: 'MoveSpeed', channels: ['slow'] }], tags: ['Status.Undying'] };
  const dataGraphs = [
    { graph_id: 'Mod.Graph.HalfOfFlat', name: '固定值减半', usage: 'attribute_calculation', return_type: 'number', graph_definition: JSON.stringify({
      nodes: [
        { id: 'flat', type: 'LoadChannelSum', data: { channel: 'flat' } },
        { id: 'half', type: 'MulFloat', data: { b: 0.5 } },
        { id: 'out', type: CONTRACT_OUTPUT_TYPES.number, data: {}, inputs: [{ id: 'value', type: 'number' }] },
      ],
      connections: [port('flat', 'half', 'a'), port('half', 'out', 'value')],
    }) },
    { graph_id: 'Mod.Graph.Broken', name: '坏图', usage: 'validation', return_type: 'boolean', graph_definition: JSON.stringify({ nodes: [], connections: [] }) },
    { graph_id: 'general_one', name: '通用图', usage: 'general', return_type: 'number', graph_definition: '{}' },
  ];
  const candidates = listGraphCandidates(dataGraphs, context);
  const ids = (list) => list.map((entry) => entry.id);
  assert.deepEqual(ids(candidates.calc), ['LudotsCore.Graph.Formula.StandardStat', 'LudotsCore.Graph.Formula.StrongestSlow', 'Mod.Graph.HalfOfFlat']);
  assert.deepEqual(ids(candidates.clamp), ['LudotsCore.Graph.Formula.UndyingClamp']);
  assert.deepEqual(ids(candidates.rule), ['LudotsCore.Graph.Validation.CrossedToZero', 'Mod.Graph.Broken']);
  assert.deepEqual(ids(candidates.magnitude), []);
  const broken = candidates.rule.find((entry) => entry.id === 'Mod.Graph.Broken');
  assert.equal(broken.ok, false);
  assert.equal(broken.core, false);
  assert.match(broken.issues[0].message, /画布上没有输出节点/);
  assert.equal(candidates.calc.find((entry) => entry.id === 'Mod.Graph.HalfOfFlat').label, '固定值减半 · Mod.Graph.HalfOfFlat');

  // 标准三通道之外没有声明 slow 时，最强减速图读不到通道，就不能选。
  const withoutSlow = listGraphCandidates([], { attributes: [{ attribute_id: 'Attack', channels: ['flat'] }], tags: [] });
  assert.equal(withoutSlow.calc.find((entry) => entry.id === 'LudotsCore.Graph.Formula.StrongestSlow').ok, false);
});

test('校验上下文里的通道声明：对象形式（属性记录）和数组形式都认', () => {
  const canvas = defaultContractCanvas('G.C', 'attribute_calculation');
  canvas.nodes.unshift({ id: 'flat', type: 'LoadChannelSum', data: { channel: 'flat' } }, { id: 'double', type: 'MulFloat', data: { b: 2 } });
  canvas.connections.push(port('flat', 'double', 'a'), port('double', 'output-output_number', 'value'));
  const asObject = validateContractGraph({ ...canvas, usage: 'attribute_calculation', return_type: 'number' }, { attributes: [{ attribute_id: 'Attack', channels: { flat: {}, mul: {} } }], tags: [] });
  assert.equal(asObject.ok, true, messages(asObject));
  const asArray = validateContractGraph({ ...canvas, usage: 'attribute_calculation', return_type: 'number' }, { attributes: [{ attribute_id: 'Attack', channels: ['flat'] }], tags: [] });
  assert.equal(asArray.ok, true, messages(asArray));
});
