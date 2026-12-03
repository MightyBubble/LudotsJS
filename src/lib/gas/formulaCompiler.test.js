import test from 'node:test';
import assert from 'node:assert/strict';
import { compileValueGraph, FORMULA_SKIP, listUnconfirmedOps, collectOps } from './formulaCompiler.js';
import { ContractError } from './errors.js';
import { strictArithmetic, f32 } from './float32.js';
import { resetFold, foldValue, FOLD_STRIDE } from './channelFold.js';

const CHANNELS = { flat: 0, pct_add: 1, mul: 2, slow: 3 };
const ATTRIBUTES = { AttackPower: 0, Strength: 1, MoveSpeed: 2 };
const TAGS = { 'Status.Active': 0, 'Status.Undying': 1 };
const CONFIG = { ratio: 0, bonus: 1 };
const resolve = {
  channel: (name) => (name in CHANNELS ? CHANNELS[name] : -1),
  attribute: (name) => (name in ATTRIBUTES ? ATTRIBUTES[name] : -1),
  tag: (name) => (name in TAGS ? TAGS[name] : -1),
  configKey: (name) => (name in CONFIG ? CONFIG[name] : -1),
};

function makeCtx(overrides = {}) {
  return {
    base: 0,
    folds: new Float32Array(4 * FOLD_STRIDE),
    selfCurrent: new Float32Array(3),
    selfBase: new Float32Array(3),
    tagCounts: new Uint16Array(2),
    config: new Float32Array(2),
    proposed: 0,
    previous: 0,
    triggerOld: 0,
    triggerNew: 0,
    stackCount: 0,
    ...overrides,
  };
}

function setFold(folds, channel, values) {
  resetFold(folds, channel * FOLD_STRIDE);
  for (const v of values) foldValue(folds, channel * FOLD_STRIDE, v, strictArithmetic);
}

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

const strongestSlow = {
  id: 'Graph.Formula.StrongestSlow',
  kind: 'Formula',
  entry: 'count',
  nodes: [
    { id: 'count', op: 'LoadChannelCount', channel: 'slow' },
    { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' },
    { id: 'one', op: 'ConstFloat', floatValue: 1 },
    { id: 'br', op: 'BranchBool' },
    { id: 'max', op: 'LoadChannelMax', channel: 'slow' },
    { id: 'slowFactor', op: 'SubFloat' },
    { id: 'retSlow', op: 'HaltReturnFloat' },
    { id: 'retOne', op: 'HaltReturnFloat' },
  ],
  controlEdges: [
    next('count', 'zero'), next('zero', 'has'), next('has', 'one'), next('one', 'br'),
    branch('br', 'true', 'max'), next('max', 'slowFactor'), next('slowFactor', 'retSlow'),
    branch('br', 'false', 'retOne'),
  ],
  valueEdges: [
    edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'),
    edge('one', 'slowFactor', 'a'), edge('max', 'slowFactor', 'b'),
    edge('slowFactor', 'retSlow', 'value'), edge('one', 'retOne', 'value'),
  ],
};

const perStack = {
  id: 'Graph.Formula.PerStack',
  entry: 'count',
  nodes: [
    { id: 'count', op: 'GetSelfTagCount', tag: 'Status.Active' },
    { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' },
    { id: 'stack', op: 'LoadEffectStack' },
    { id: 'ten', op: 'ConstFloat', floatValue: 10 },
    { id: 'scaled', op: 'MulFloat' },
    { id: 'br', op: 'BranchBool' },
    { id: 'ret', op: 'HaltReturnFloat' },
    { id: 'skip', op: 'HaltSkip' },
  ],
  controlEdges: [
    next('count', 'zero'), next('zero', 'has'), next('has', 'stack'), next('stack', 'ten'),
    next('ten', 'scaled'), next('scaled', 'br'), branch('br', 'true', 'ret'), branch('br', 'false', 'skip'),
  ],
  valueEdges: [
    edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('stack', 'scaled', 'a'),
    edge('ten', 'scaled', 'b'), edge('has', 'br', 'condition'), edge('scaled', 'ret', 'value'),
  ],
};

const crossedToZero = {
  id: 'Graph.Validation.CrossedToZero',
  kind: 'Validation',
  nodes: [
    { id: 'old', op: 'LoadTriggerOldValue' },
    { id: 'new', op: 'LoadTriggerNewValue' },
    { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'oldPos', op: 'CompareGtFloat' },
    { id: 'newNonPos', op: 'CompareLteFloat' },
    { id: 'both', op: 'AndBool' },
  ],
  valueEdges: [
    edge('old', 'oldPos', 'a'), edge('zero', 'oldPos', 'b'), edge('new', 'newNonPos', 'a'),
    edge('zero', 'newNonPos', 'b'), edge('oldPos', 'both', 'a'), edge('newNonPos', 'both', 'b'),
  ],
};

const undyingClamp = {
  id: 'Graph.Formula.UndyingClamp',
  entry: 'undying',
  nodes: [
    { id: 'undying', op: 'GetSelfTagCount', tag: 'Status.Undying' },
    { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' },
    { id: 'proposed', op: 'LoadProposedValue' },
    { id: 'one', op: 'ConstFloat', floatValue: 1 },
    { id: 'floored', op: 'MaxFloat' },
    { id: 'br', op: 'BranchBool' },
    { id: 'retFloor', op: 'HaltReturnFloat' },
    { id: 'retRaw', op: 'HaltReturnFloat' },
  ],
  controlEdges: [
    next('undying', 'zero'), next('zero', 'has'), next('has', 'proposed'), next('proposed', 'one'),
    next('one', 'floored'), next('floored', 'br'), branch('br', 'true', 'retFloor'), branch('br', 'false', 'retRaw'),
  ],
  valueEdges: [
    edge('undying', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'),
    edge('proposed', 'floored', 'a'), edge('one', 'floored', 'b'),
    edge('floored', 'retFloor', 'value'), edge('proposed', 'retRaw', 'value'),
  ],
};

const compileFailure = (graph, options) => {
  assert.throws(() => compileValueGraph(graph, options), (error) => {
    assert.ok(error instanceof ContractError, '应当抛 ContractError');
    return true;
  });
};

test('纯数据流图：标准公式 (Base + Σflat) × (1 + Σpct) × Πmul', () => {
  const program = compileValueGraph(standardStat, { resolve });
  const ctx = makeCtx({ base: 100 });
  setFold(ctx.folds, CHANNELS.flat, [20]);
  setFold(ctx.folds, CHANNELS.pct_add, [0.5]);
  setFold(ctx.folds, CHANNELS.mul, [1.1]);
  const expected = strictArithmetic.mul(strictArithmetic.mul(strictArithmetic.add(100, 20), strictArithmetic.add(1, 0.5)), f32(1.1));
  assert.equal(program.run(ctx), expected);
  assert.deepEqual(program.deps.channels.sort(), [CHANNELS.flat, CHANNELS.mul, CHANNELS.pct_add].sort());
  assert.deepEqual(program.deps.attributes, []);
  assert.equal(program.stats.instructions, standardStat.nodes.length + 1);
});

test('纯数据流图：节点书写顺序不影响结果', () => {
  const shuffled = { ...standardStat, nodes: [...standardStat.nodes].reverse() };
  const program = compileValueGraph(shuffled, { resolve });
  const ctx = makeCtx({ base: 100 });
  setFold(ctx.folds, CHANNELS.flat, [20]);
  ctx.folds[CHANNELS.mul * FOLD_STRIDE + 1] = 1;
  assert.equal(program.run(ctx), 120);
});

test('带分支的图：最强减速生效，没有减速时为 1', () => {
  const program = compileValueGraph(strongestSlow, { resolve });
  const ctx = makeCtx();
  setFold(ctx.folds, CHANNELS.slow, [0.2, 0.5]);
  assert.equal(program.run(ctx), 0.5);
  setFold(ctx.folds, CHANNELS.slow, []);
  assert.equal(program.run(ctx), 1);
});

test('幅度图：HaltSkip 表示这次不生效', () => {
  const program = compileValueGraph(perStack, { resolve, purpose: 'magnitude' });
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([2]), stackCount: 3 })), 30);
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([0]), stackCount: 3 })), FORMULA_SKIP);
});

test('规则图：只在跨越零的那一拍为真', () => {
  const program = compileValueGraph(crossedToZero, { resolve, purpose: 'rule' });
  assert.equal(program.run(makeCtx({ triggerOld: 5, triggerNew: 0 })), true);
  assert.equal(program.run(makeCtx({ triggerOld: 5, triggerNew: 3 })), false);
  assert.equal(program.run(makeCtx({ triggerOld: 0, triggerNew: -1 })), false);
  assert.equal(program.run(makeCtx({ triggerOld: 0.5, triggerNew: -0.5 })), true);
  assert.deepEqual(listUnconfirmedOps(program).map((entry) => entry.name), ['LoadTriggerOldValue', 'LoadTriggerNewValue', 'CompareLteFloat', 'AndBool']);
});

test('钳制图：有不死标签时保底 1 点', () => {
  const program = compileValueGraph(undyingClamp, { resolve, purpose: 'clamp' });
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([0, 1]), proposed: -30 })), 1);
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([0, 0]), proposed: -30 })), -30);
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([0, 1]), proposed: 40 })), 40);
});

test('旧节点类型走别名表', () => {
  const graph = {
    id: 'Legacy',
    nodes: [
      { id: 'a', op: 'number', floatValue: 2 },
      { id: 'b', op: 'number', floatValue: 3 },
      { id: 'c', op: 'multiply' },
      { id: 'out', op: 'output_number' },
    ],
    valueEdges: [edge('a', 'c', 'a'), edge('b', 'c', 'b'), { from: 'c', to: 'out', toPort: 'in' }],
  };
  assert.equal(compileValueGraph(graph).run(makeCtx()), 6);
  assert.deepEqual(collectOps(graph), ['ConstFloat', 'MulFloat', 'HaltReturnFloat']);
});

test('读取自身属性、标签计数和配置参数', () => {
  const graph = {
    id: 'Reads',
    nodes: [
      { id: 'str', op: 'LoadSelfAttribute', attribute: 'Strength' },
      { id: 'strBase', op: 'LoadSelfAttributeBase', attribute: 'Strength' },
      { id: 'add', op: 'AddFloat' },
      { id: 'tags', op: 'GetSelfTagCount', tag: 'Status.Active' },
      { id: 'mul', op: 'MulFloat' },
      { id: 'bonus', op: 'LoadConfigFloat', configKey: 'bonus' },
      { id: 'result', op: 'AddFloat' },
    ],
    valueEdges: [
      edge('str', 'add', 'a'), edge('strBase', 'add', 'b'), edge('add', 'mul', 'a'), edge('tags', 'mul', 'b'),
      edge('mul', 'result', 'a'), edge('bonus', 'result', 'b'),
    ],
  };
  const program = compileValueGraph(graph, { resolve, purpose: 'magnitude' });
  const ctx = makeCtx({ tagCounts: Uint16Array.from([3]), config: Float32Array.from([0, 7]) });
  ctx.selfCurrent[ATTRIBUTES.Strength] = 10;
  ctx.selfBase[ATTRIBUTES.Strength] = 4;
  assert.equal(program.run(ctx), 49);
  assert.deepEqual(program.deps.attributes, [ATTRIBUTES.Strength]);
  assert.deepEqual(program.deps.tags, [TAGS['Status.Active']]);
  assert.deepEqual(program.deps.configKeys, [CONFIG.bonus]);
});

test('SelectFloat：纯数据流图里的条件选择，两种结果都对', () => {
  const graph = {
    id: 'Select.Test',
    nodes: [
      { id: 'tags', op: 'GetSelfTagCount', tag: 'Status.Undying' },
      { id: 'zero', op: 'ConstFloat', floatValue: 0 },
      { id: 'has', op: 'CompareGtFloat' },
      { id: 'one', op: 'ConstFloat', floatValue: 1 },
      { id: 'proposed', op: 'LoadProposedValue' },
      { id: 'pick', op: 'SelectFloat' },
    ],
    valueEdges: [
      edge('tags', 'has', 'a'), edge('zero', 'has', 'b'),
      edge('has', 'pick', 'condition'), edge('one', 'pick', 'a'), edge('proposed', 'pick', 'b'),
    ],
  };
  const program = compileValueGraph(graph, { resolve, purpose: 'clamp' });
  assert.equal(program.run(makeCtx({ proposed: -30, tagCounts: Uint16Array.from([0, 1]) })), 1);
  assert.equal(program.run(makeCtx({ proposed: -30, tagCounts: Uint16Array.from([0, 0]) })), -30);
  // SkipWhen 只属于幅度图，钳制图里不能用。
  compileFailure({ ...graph, id: 'Skip.Clamp', nodes: graph.nodes.map((n) => (n.id === 'pick' ? { id: 'pick', op: 'SkipWhen' } : n)), valueEdges: graph.valueEdges.filter((e) => e.toPort !== 'a') }, { resolve, purpose: 'clamp' });
});

test('SkipWhen：条件成立时幅度图返回「本次不生效」', () => {
  const graph = {
    id: 'Skip.Test',
    nodes: [
      { id: 'tags', op: 'GetSelfTagCount', tag: 'Status.Active' },
      { id: 'zero', op: 'ConstFloat', floatValue: 0 },
      { id: 'none', op: 'CompareEqFloat' },
      { id: 'stack', op: 'LoadEffectStack' },
      { id: 'per', op: 'ConstFloat', floatValue: 5 },
      { id: 'mul', op: 'MulFloat' },
      { id: 'gate', op: 'SkipWhen' },
    ],
    valueEdges: [
      edge('tags', 'none', 'a'), edge('zero', 'none', 'b'),
      edge('stack', 'mul', 'a'), edge('per', 'mul', 'b'),
      edge('none', 'gate', 'condition'), edge('mul', 'gate', 'value'),
    ],
  };
  const program = compileValueGraph(graph, { resolve, purpose: 'magnitude' });
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([0, 0]), stackCount: 3 })), FORMULA_SKIP);
  assert.equal(program.run(makeCtx({ tagCounts: Uint16Array.from([2, 0]), stackCount: 3 })), 15);
});

test('不在词表里的 op 一律拒绝，并给出改法', () => {
  for (const op of ['RandomFloat01', 'LoadAttribute', 'ReadCalendarDayIndex', 'SendEvent', 'blackboard_get']) {
    const graph = { id: `Bad.${op}`, nodes: [{ id: 'a', op }, { id: 'ret', op: 'HaltReturnFloat' }], entry: 'a', controlEdges: [next('a', 'ret')] };
    assert.throws(() => compileValueGraph(graph), (error) => {
      assert.ok(error instanceof ContractError);
      assert.ok(error.issues.some((i) => i.message.includes(op)));
      return true;
    }, op);
  }
});

test('op 用错了图用途会被拒绝', () => {
  compileFailure(crossedToZero, { resolve, purpose: 'calc' });
  compileFailure(perStack, { resolve, purpose: 'calc' });
  compileFailure(undyingClamp, { resolve, purpose: 'calc' });
  compileFailure({ ...standardStat, id: 'SkipInCalc', nodes: [...standardStat.nodes, { id: 'skip', op: 'HaltSkip' }] }, { resolve });
});

test('图种与返回类型必须匹配', () => {
  compileFailure({ ...standardStat, kind: 'Validation' }, { resolve });
  compileFailure({ ...crossedToZero, kind: 'Formula' }, { resolve, purpose: 'rule' });
  compileFailure({ ...standardStat, kind: 'Effect' }, { resolve });
});

test('控制流成环被拒绝', () => {
  const graph = {
    id: 'Loop', entry: 'a',
    nodes: [{ id: 'a', op: 'ConstFloat', floatValue: 1 }, { id: 'b', op: 'Jump' }, { id: 'ret', op: 'HaltReturnFloat' }],
    controlEdges: [next('a', 'b'), next('b', 'a')],
    valueEdges: [edge('a', 'ret', 'value')],
  };
  assert.throws(() => compileValueGraph(graph), (error) => {
    assert.ok(error.issues.some((i) => i.message.includes('控制流成环')));
    return true;
  });
});

test('值边成环被拒绝', () => {
  const graph = {
    id: 'ValueLoop',
    nodes: [{ id: 'a', op: 'AddFloat' }, { id: 'b', op: 'AddFloat' }],
    valueEdges: [edge('a', 'b', 'a'), edge('b', 'a', 'a')],
  };
  assert.throws(() => compileValueGraph(graph), (error) => {
    assert.equal(error.code, 'GAS.FORMULA.ERR.ValueCycle');
    return true;
  });
});

test('从 entry 走不到的节点被拒绝', () => {
  const graph = { ...strongestSlow, controlEdges: strongestSlow.controlEdges.filter((e) => !(e.from === 'br' && e.fromPort === 'false')) };
  assert.throws(() => compileValueGraph(graph, { resolve }), (error) => {
    assert.ok(error.issues.some((i) => i.message.includes('retOne')));
    return true;
  });
});

test('一个分支里算出的值不能被另一个分支读取', () => {
  // 把常量 1 挪进 true 分支，false 分支的返回节点仍然读它。
  const graph = {
    ...strongestSlow,
    controlEdges: [
      next('count', 'zero'), next('zero', 'has'), next('has', 'br'),
      branch('br', 'true', 'one'), next('one', 'max'), next('max', 'slowFactor'), next('slowFactor', 'retSlow'),
      branch('br', 'false', 'retOne'),
    ],
  };
  assert.throws(() => compileValueGraph(graph, { resolve }), (error) => {
    assert.ok(error.issues.some((i) => i.message.includes('retOne') && i.message.includes('one')));
    return true;
  });
});

test('结构问题：缺输入、类型不匹配、缺控制边、缺分支、重复 id', () => {
  compileFailure({ ...standardStat, valueEdges: standardStat.valueEdges.slice(1) }, { resolve });
  compileFailure({ ...strongestSlow, valueEdges: strongestSlow.valueEdges.map((e) => (e.to === 'br' ? edge('one', 'br', 'condition') : e)) }, { resolve });
  compileFailure({ ...strongestSlow, controlEdges: strongestSlow.controlEdges.filter((e) => !(e.from === 'max')) }, { resolve });
  compileFailure({ ...strongestSlow, controlEdges: strongestSlow.controlEdges.filter((e) => !(e.from === 'br' && e.fromPort === 'true')) }, { resolve });
  compileFailure({ ...standardStat, nodes: standardStat.nodes.map((n, i) => (i === 1 ? { ...n, id: 'base' } : n)) }, { resolve });
  compileFailure({ id: 'NoEntry', ...strongestSlow, entry: undefined }, { resolve });
});

test('名字解析不到就失败', () => {
  compileFailure(standardStat, { resolve: { ...resolve, channel: () => -1 } });
  compileFailure(perStack, { resolve: { ...resolve, tag: () => -1 }, purpose: 'magnitude' });
});

test('节点上的未知字段被拒绝', () => {
  compileFailure({ ...standardStat, nodes: standardStat.nodes.map((n, i) => (i === 0 ? { ...n, extra: 1 } : n)) }, { resolve });
});

test('寄存器用尽时失败', () => {
  const nodes = Array.from({ length: 33 }, (_, i) => ({ id: `c${i}`, op: 'ConstFloat', floatValue: i }));
  nodes.push({ id: 'ret', op: 'HaltReturnFloat' });
  const graph = { id: 'TooMany', nodes, valueEdges: [edge('c0', 'ret', 'value')] };
  assert.throws(() => compileValueGraph(graph), (error) => {
    assert.equal(error.code, 'GAS.FORMULA.ERR.RegistersExhausted');
    return true;
  });
});

test('运行结果与手算的 float32 逐步一致', () => {
  const graph = {
    id: 'Chain',
    nodes: [
      { id: 'a', op: 'ConstFloat', floatValue: 0.1 },
      { id: 'b', op: 'ConstFloat', floatValue: 0.2 },
      { id: 'c', op: 'ConstFloat', floatValue: 0.3 },
      { id: 'ab', op: 'AddFloat' },
      { id: 'abc', op: 'AddFloat' },
    ],
    valueEdges: [edge('a', 'ab', 'a'), edge('b', 'ab', 'b'), edge('ab', 'abc', 'a'), edge('c', 'abc', 'b')],
  };
  const program = compileValueGraph(graph);
  assert.equal(program.run(makeCtx()), strictArithmetic.add(strictArithmetic.add(f32(0.1), f32(0.2)), f32(0.3)));
});

test('除数为 0：常量 0 在编译期拦下，运行期变出来的 0 失败关闭', () => {
  const issuesOf = (fn) => {
    try {
      fn();
    } catch (error) {
      if (error instanceof ContractError) return error;
      throw error;
    }
    throw new Error('期望这里失败关闭，却没有抛错');
  };
  const byConstZero = {
    id: 'Graph.Formula.DivByConstZero',
    nodes: [{ id: 'hp', op: 'LoadSelfAttribute', attribute: 'AttackPower' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 }, { id: 'div', op: 'DivFloat' }],
    valueEdges: [edge('hp', 'div', 'a'), edge('zero', 'div', 'b')],
  };
  assert.match(issuesOf(() => compileValueGraph(byConstZero, { resolve, purpose: 'magnitude' })).issues.map((item) => `${item.field_path}: ${item.message}`).join('\n'), /div\.b: DivFloat 的除数是常量 0/);

  const byAttribute = {
    id: 'Graph.Formula.DivByAttribute',
    nodes: [{ id: 'hp', op: 'LoadSelfAttribute', attribute: 'AttackPower' }, { id: 'divisor', op: 'LoadSelfAttribute', attribute: 'Strength' }, { id: 'div', op: 'DivFloat' }],
    valueEdges: [edge('hp', 'div', 'a'), edge('divisor', 'div', 'b')],
  };
  const program = compileValueGraph(byAttribute, { resolve, purpose: 'magnitude' });
  const ctx = makeCtx();
  ctx.selfCurrent[ATTRIBUTES.AttackPower] = 10;
  ctx.selfCurrent[ATTRIBUTES.Strength] = 0;
  assert.equal(issuesOf(() => program.run(ctx)).code, 'GAS.FORMULA.ERR.DivideByZero');
  ctx.selfCurrent[ATTRIBUTES.Strength] = 4;
  assert.equal(program.run(ctx), 2.5);
});

test('纯数据流图必须恰好一个输出节点：两个没有下游的节点在编译期拦下', () => {
  const twoSinks = {
    id: 'Graph.Formula.TwoSinks',
    nodes: [...standardStat.nodes, { id: 'loose', op: 'ConstFloat', floatValue: 1 }],
    valueEdges: standardStat.valueEdges,
  };
  let error = null;
  try {
    compileValueGraph(twoSinks, { resolve });
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof ContractError);
  assert.equal(error.code, 'GAS.FORMULA.ERR.OutputCount');
  assert.deepEqual(error.issues.map((item) => item.field_path), ['result', 'loose']);
});
