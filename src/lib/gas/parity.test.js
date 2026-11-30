import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import {
  createWorld, spawnEntity, initBase, setBase, writeCurrent, addContribution, updateContribution, removeContribution,
  setTagCount, setVariant, recomputeDirty, consumeChanges, readCurrent,
} from './aggregator.js';
import { codegenAvailable } from './codegen.js';
import { ContractError } from './errors.js';
import { strictArithmetic, fastArithmetic, f32 } from './float32.js';

const edge = (from, to, toPort) => ({ from, to, toPort });
const next = (from, to) => ({ from, fromPort: 'next', to });
const branch = (from, port, to) => ({ from, fromPort: port, to });

const standardStat = {
  id: 'G.std', entry: 'base',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'flat', op: 'LoadChannelSum', channel: 'flat' }, { id: 'add', op: 'AddFloat' },
    { id: 'pct', op: 'LoadChannelSum', channel: 'pct_add' }, { id: 'one', op: 'ConstFloat', floatValue: 1 }, { id: 'pctTotal', op: 'AddFloat' },
    { id: 'mul', op: 'LoadChannelProduct', channel: 'mul' }, { id: 'scaled', op: 'MulFloat' }, { id: 'result', op: 'MulFloat' }, { id: 'ret', op: 'HaltReturnFloat' },
  ],
  controlEdges: [['base', 'flat'], ['flat', 'add'], ['add', 'pct'], ['pct', 'one'], ['one', 'pctTotal'], ['pctTotal', 'mul'], ['mul', 'scaled'], ['scaled', 'result'], ['result', 'ret']].map(([a, b]) => next(a, b)),
  valueEdges: [edge('base', 'add', 'a'), edge('flat', 'add', 'b'), edge('pct', 'pctTotal', 'a'), edge('one', 'pctTotal', 'b'), edge('add', 'scaled', 'a'), edge('pctTotal', 'scaled', 'b'), edge('scaled', 'result', 'a'), edge('mul', 'result', 'b'), edge('result', 'ret', 'value')],
};

// 带分支和一张读别的属性的公式：底数 + 通道最大值，血量低于一半时再乘 2。
const lowHealthDouble = {
  id: 'G.low', entry: 'base',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'mx', op: 'LoadChannelMax', channel: 'bonus' }, { id: 'sum', op: 'AddFloat' },
    { id: 'hp', op: 'LoadSelfAttribute', attribute: 'Health' }, { id: 'half', op: 'ConstFloat', floatValue: 50 }, { id: 'low', op: 'CompareLtFloat' },
    { id: 'br', op: 'BranchBool' }, { id: 'two', op: 'ConstFloat', floatValue: 2 }, { id: 'dbl', op: 'MulFloat' },
    { id: 'retDbl', op: 'HaltReturnFloat' }, { id: 'retSum', op: 'HaltReturnFloat' },
  ],
  controlEdges: [next('base', 'mx'), next('mx', 'sum'), next('sum', 'hp'), next('hp', 'half'), next('half', 'low'), next('low', 'br'), branch('br', 'true', 'two'), next('two', 'dbl'), next('dbl', 'retDbl'), branch('br', 'false', 'retSum')],
  valueEdges: [edge('base', 'sum', 'a'), edge('mx', 'sum', 'b'), edge('hp', 'low', 'a'), edge('half', 'low', 'b'), edge('low', 'br', 'condition'), edge('sum', 'dbl', 'a'), edge('two', 'dbl', 'b'), edge('dbl', 'retDbl', 'value'), edge('sum', 'retSum', 'value')],
};

// 带 Jump 的图：代码生成处理不了，属性会走通用路径。语义是「血量低于一半时底数加成，否则就是底数」。
const jumped = {
  id: 'G.jump', entry: 'base',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'hp', op: 'LoadSelfAttribute', attribute: 'Health' }, { id: 'half', op: 'ConstFloat', floatValue: 50 },
    { id: 'low', op: 'CompareLtFloat' }, { id: 'br', op: 'BranchBool' }, { id: 'seven', op: 'ConstFloat', floatValue: 7 }, { id: 'plus', op: 'AddFloat' },
    { id: 'retPlus', op: 'HaltReturnFloat' }, { id: 'skip', op: 'Jump' }, { id: 'retBase', op: 'HaltReturnFloat' },
  ],
  controlEdges: [next('base', 'hp'), next('hp', 'half'), next('half', 'low'), next('low', 'br'), branch('br', 'true', 'seven'), next('seven', 'plus'), next('plus', 'retPlus'), branch('br', 'false', 'skip'), next('skip', 'retBase')],
  valueEdges: [edge('hp', 'low', 'a'), edge('half', 'low', 'b'), edge('low', 'br', 'condition'), edge('base', 'plus', 'a'), edge('seven', 'plus', 'b'), edge('plus', 'retPlus', 'value'), edge('base', 'retBase', 'value')],
};

// 顺序两个分支，汇合在同一个返回节点上。
const nested = {
  id: 'G.nested', entry: 'a',
  nodes: [
    { id: 'a', op: 'GetSelfTagCount', tag: 'Status.A' }, { id: 'b', op: 'GetSelfTagCount', tag: 'Status.B' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'hasA', op: 'CompareGtFloat' }, { id: 'hasB', op: 'CompareGtFloat' }, { id: 'brA', op: 'BranchBool' }, { id: 'brB', op: 'BranchBool' },
    { id: 'base', op: 'LoadAttrBase' }, { id: 'x10', op: 'ConstFloat', floatValue: 10 }, { id: 'x3', op: 'ConstFloat', floatValue: 3 }, { id: 'x05', op: 'ConstFloat', floatValue: 0.5 },
    { id: 'm10', op: 'MulFloat' }, { id: 'm3', op: 'MulFloat' }, { id: 'm05', op: 'MulFloat' }, { id: 'r10', op: 'HaltReturnFloat' }, { id: 'r3', op: 'HaltReturnFloat' }, { id: 'r05', op: 'HaltReturnFloat' },
  ],
  controlEdges: [next('a', 'b'), next('b', 'zero'), next('zero', 'hasA'), next('hasA', 'hasB'), next('hasB', 'base'), next('base', 'x10'), next('x10', 'x3'), next('x3', 'x05'), next('x05', 'm10'), next('m10', 'm3'), next('m3', 'm05'), next('m05', 'brA'),
    branch('brA', 'true', 'r10'), branch('brA', 'false', 'brB'), branch('brB', 'true', 'r3'), branch('brB', 'false', 'r05')],
  valueEdges: [edge('a', 'hasA', 'a'), edge('zero', 'hasA', 'b'), edge('b', 'hasB', 'a'), edge('zero', 'hasB', 'b'), edge('hasA', 'brA', 'condition'), edge('hasB', 'brB', 'condition'),
    edge('base', 'm10', 'a'), edge('x10', 'm10', 'b'), edge('base', 'm3', 'a'), edge('x3', 'm3', 'b'), edge('base', 'm05', 'a'), edge('x05', 'm05', 'b'),
    edge('m10', 'r10', 'value'), edge('m3', 'r3', 'value'), edge('m05', 'r05', 'value')],
};

const perStrength = {
  id: 'G.live', entry: 'stack',
  nodes: [
    { id: 'stack', op: 'LoadEffectStack' }, { id: 'str', op: 'LoadSelfAttribute', attribute: 'Strength' }, { id: 'bonus', op: 'LoadConfigFloat', configKey: 'bonus' },
    { id: 'mul', op: 'MulFloat' }, { id: 'total', op: 'AddFloat' }, { id: 'cnt', op: 'GetSelfTagCount', tag: 'Status.A' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' }, { id: 'br', op: 'BranchBool' }, { id: 'ret', op: 'HaltReturnFloat' }, { id: 'skip', op: 'HaltSkip' },
  ],
  controlEdges: [next('stack', 'str'), next('str', 'bonus'), next('bonus', 'mul'), next('mul', 'total'), next('total', 'cnt'), next('cnt', 'zero'), next('zero', 'has'), next('has', 'br'), branch('br', 'true', 'ret'), branch('br', 'false', 'skip')],
  valueEdges: [edge('stack', 'mul', 'a'), edge('str', 'mul', 'b'), edge('mul', 'total', 'a'), edge('bonus', 'total', 'b'), edge('cnt', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'), edge('total', 'ret', 'value')],
};

const undying = {
  id: 'G.clamp', entry: 'undying',
  nodes: [
    { id: 'undying', op: 'GetSelfTagCount', tag: 'Status.Undying' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 }, { id: 'one', op: 'ConstFloat', floatValue: 1 },
    { id: 'has', op: 'CompareGtFloat' }, { id: 'proposed', op: 'LoadProposedValue' }, { id: 'floored', op: 'MaxFloat' }, { id: 'br', op: 'BranchBool' },
    { id: 'retFloor', op: 'HaltReturnFloat' }, { id: 'retRaw', op: 'HaltReturnFloat' },
  ],
  controlEdges: [next('undying', 'zero'), next('zero', 'one'), next('one', 'has'), next('has', 'proposed'), next('proposed', 'floored'), next('floored', 'br'), branch('br', 'true', 'retFloor'), branch('br', 'false', 'retRaw')],
  valueEdges: [edge('undying', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'), edge('proposed', 'floored', 'a'), edge('one', 'floored', 'b'), edge('floored', 'retFloor', 'value'), edge('proposed', 'retRaw', 'value')],
};

const CHANNELS = { flat: {}, pct_add: {}, mul: {}, bonus: {}, slow: {} };
const attributes = {
  AttackPower: { mode: 'Computed', channels: CHANNELS, calcGraph: 'G.std', variants: { Warrior: 'G.low', Ranger: 'G.jump', Monk: 'G.nested' } },
  Health: { mode: 'Direct', constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' }, clampGraph: 'G.clamp' } },
  MaxHealth: { mode: 'Computed', channels: CHANNELS, calcGraph: 'G.std' },
  Rage: { mode: 'Computed', channels: CHANNELS, calcGraph: 'G.jump' },
  Speed: { mode: 'Computed', channels: CHANNELS, calcGraph: 'G.nested' },
  Strength: { mode: 'Computed', channels: CHANNELS, calcGraph: 'G.std' },
  Free: { mode: 'Direct' },
};
const graphs = { 'G.std': standardStat, 'G.low': lowHealthDouble, 'G.jump': jumped, 'G.nested': nested, 'G.live': perStrength, 'G.clamp': undying };

function build(arithmetic, specialize) {
  const schema = compileDefinitions(attributes, graphs, { arithmetic, magnitudeGraphIds: ['G.live'], specialize });
  const world = createWorld(schema, 3, { changeCapacity: 8192 });
  // 属性编号按名字排序，初值必须按名字给，不能按书写顺序。
  const initial = { AttackPower: 60.37, Free: 1.5, Health: 95.5, MaxHealth: 101.125, Rage: 9.1, Speed: 299.3, Strength: 5.77 };
  for (let e = 0; e < 3; e++) {
    spawnEntity(world, e);
    initBase(world, e, schema.names.map((name, index) => f32(initial[name] + e * (13.1 + index * 3.3))));
  }
  // 出生后先静默收敛一次，否则计算型属性还是 0，直写血值会按「已结算的上限 0」被钳掉。
  recomputeDirty(world, true);
  return { world, schema };
}

// 固定种子的伪随机数，保证两次运行做同样的操作。
const rng = (seed) => () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

/** 一串混合操作，把每一条变化记录和最终值都收集起来。中途失败关闭时记下是哪一步、什么理由，然后停。 */
function play(schema, world, seed) {
  const random = rng(seed);
  const id = (name) => schema.ids.get(name);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const value = () => f32((random() - 0.25) * 200);
  const liveSource = () => ({ stack: Math.floor(random() * 5), config: [f32(random() * 20)] });
  const slots = new Map();
  let slotSeq = 0;
  const log = [];
  let failure = null;
  // 失败关闭也属于合同：两个世界必须在同一步以同样的理由失败。
  const guard = (fn) => {
    if (failure) return;
    try {
      fn();
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      failure = error.message;
    }
  };
  const settle = (silent) => {
    guard(() => recomputeDirty(world, silent));
    consumeChanges(world, (entity, attrId, old, next) => log.push(`${entity}:${schema.names[attrId]}:${old}:${next}`));
  };
  const computed = ['AttackPower', 'MaxHealth', 'Rage', 'Speed', 'Strength'];
  const channels = Object.keys(CHANNELS);
  const tags = schema.tags.paths;
  const variants = [null, 'Warrior', 'Ranger', 'Monk'];
  const liveProgram = schema.magnitudePrograms.get('G.live');
  for (let step = 0; step < 900 && !failure; step++) {
    const e = Math.floor(random() * 3);
    const roll = random();
    if (roll < 0.2) {
      const target = pick(computed);
      const v = value();
      guard(() => setBase(world, e, id(target), v));
    } else if (roll < 0.35) {
      const target = pick(['Health', 'Free']);
      const v = value();
      guard(() => writeCurrent(world, e, id(target), v));
    } else if (roll < 0.55) {
      const name = `s${slotSeq++}`;
      const live = random() < 0.3;
      const source = live ? { program: liveProgram, ...liveSource() } : value();
      // Live 幅度图读的是 Strength，不能再挂到 Strength 自己身上：那会形成自激反馈，按合同在 64 轮后失败关闭。
      const target = live ? pick(['AttackPower', 'MaxHealth', 'Rage', 'Speed']) : pick(computed);
      const channel = channels.indexOf(pick(channels));
      let slot = -1;
      guard(() => { slot = addContribution(world, e, id(target), channel, source); });
      if (!failure) slots.set(name, { e, slot, live });
    } else if (roll < 0.65 && slots.size) {
      const [name, held] = pick([...slots]);
      // 常量贡献和 Live 贡献不能互相改，按挂上去时的种类更新。
      const source = held.live ? liveSource() : value();
      guard(() => updateContribution(world, held.e, held.slot, source));
    } else if (roll < 0.72 && slots.size) {
      const [name, held] = pick([...slots]);
      guard(() => removeContribution(world, held.e, held.slot));
      slots.delete(name);
    } else if (roll < 0.88) {
      const tag = tags.indexOf(pick(tags));
      const count = Math.floor(random() * 4);
      guard(() => setTagCount(world, e, tag, count));
    } else if (roll < 0.94) {
      const variant = pick(variants);
      guard(() => setVariant(world, e, id('AttackPower'), variant));
    } else {
      const v = value();
      guard(() => writeCurrent(world, e, id('Health'), v));
    }
    const settleRoll = random();
    if (settleRoll < 0.6) settle(settleRoll >= 0.6 * 0.8);
    if (failure) log.push(`FAIL:${step}:${failure}`);
  }
  settle(false);
  const final = Array.from({ length: 3 }, (_, e) => Array.from({ length: schema.count }, (_, a) => readCurrent(world, e, a)));
  return { log, final };
}

test('特化路径确实在用：属性有生成的系统', (t) => {
  if (!codegenAvailable()) { t.skip('这个环境禁止 new Function'); return; }
  const { schema } = build(strictArithmetic, true);
  // Speed 的公式只有顺序分支，能编；Rage 带 Jump，编不了，走通用路径。
  assert.ok(schema.systems[schema.ids.get('Speed')], '系统存在');
});

for (const [label, arithmetic] of [['严格', strictArithmetic], ['快速', fastArithmetic]]) {
  test(`${label}模式：生成的特化系统和通用系统逐位一致`, (t) => {
    if (!codegenAvailable()) { t.skip('这个环境禁止 new Function'); return; }
    for (const seed of [1, 7, 42, 99, 123, 777, 2026, 31337, 65537, 20261130, 314159, 271828]) {
      const a = build(arithmetic, true);
      const b = build(arithmetic, false);
      const left = play(a.schema, a.world, seed);
      const right = play(b.schema, b.world, seed);
      assert.deepEqual(left.final, right.final, `种子 ${seed}：最终值不一致`);
      assert.deepEqual(left.log, right.log, `种子 ${seed}：变化记录不一致`);
      assert.ok(left.log.length > 100, '操作序列应该真的触发了不少变化');
    }
  });
}

test('两个模式各自的结果符合手算：标准公式', () => {
  const { schema, world } = build(strictArithmetic, true);
  const e = 1;
  const attr = schema.ids.get('Strength');
  writeCurrent(world, e, schema.ids.get('Health'), 1000);
  setVariant(world, e, schema.ids.get('AttackPower'), null);
  setBase(world, e, attr, f32(10.1));
  addContribution(world, e, attr, 0, f32(20.2));
  addContribution(world, e, attr, 1, f32(0.5));
  addContribution(world, e, attr, 2, f32(1.1));
  recomputeDirty(world, true);
  const expected = strictArithmetic.mul(strictArithmetic.mul(strictArithmetic.add(f32(10.1), f32(20.2)), strictArithmetic.add(1, f32(0.5))), f32(1.1));
  assert.equal(readCurrent(world, e, attr), expected);
});

test('带 Jump 的公式走通用路径，结果与手算一致', () => {
  const { schema, world } = build(strictArithmetic, true);
  const e = 0;
  setBase(world, e, schema.ids.get('Rage'), 100);
  writeCurrent(world, e, schema.ids.get('Health'), 80);
  recomputeDirty(world, true);
  assert.equal(readCurrent(world, e, schema.ids.get('Rage')), 100);
  writeCurrent(world, e, schema.ids.get('Health'), 10);
  recomputeDirty(world, true);
  assert.equal(readCurrent(world, e, schema.ids.get('Rage')), 107);
});

test('结果超出 float32 范围时失败关闭，快速模式也不能把无穷大写进存储', () => {
  for (const [label, arithmetic] of [['严格', strictArithmetic], ['快速', fastArithmetic]]) {
    for (const specialize of [true, false]) {
      const schema = compileDefinitions(
        { Gold: { mode: 'Computed', channels: { mul: {} }, calcGraph: 'G.mulOnly' } },
        { 'G.mulOnly': { id: 'G.mulOnly', entry: 'base', nodes: [{ id: 'base', op: 'LoadAttrBase' }, { id: 'mul', op: 'LoadChannelProduct', channel: 'mul' }, { id: 'r', op: 'MulFloat' }, { id: 'ret', op: 'HaltReturnFloat' }],
          controlEdges: [next('base', 'mul'), next('mul', 'r'), next('r', 'ret')], valueEdges: [edge('base', 'r', 'a'), edge('mul', 'r', 'b'), edge('r', 'ret', 'value')] } },
        { arithmetic, specialize },
      );
      const world = createWorld(schema, 1);
      spawnEntity(world, 0);
      initBase(world, 0, [1e30]);
      recomputeDirty(world, true);
      addContribution(world, 0, schema.ids.get('Gold'), 0, 1e30);
      assert.throws(() => recomputeDirty(world, true), (error) => error.code === 'GAS.ATTR.ERR.NonFiniteResult', `${label}模式 specialize=${specialize}`);
      assert.ok(Number.isFinite(readCurrent(world, 0, schema.ids.get('Gold'))), '失败后存储里不能留下无穷大');
    }
  }
});
