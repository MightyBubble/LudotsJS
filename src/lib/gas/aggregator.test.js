import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinitions } from './definitions.js';
import {
  createWorld, spawnEntity, initBase, setBase, addBase, writeCurrent, addCurrent,
  addContribution, updateContribution, removeContribution, setTagCount, setVariant,
  recomputeDirty, recomputeEntity, consumeChanges, resetStats, readCurrent, readBase,
} from './aggregator.js';
import { dispatchEvents } from './events.js';
import { strictArithmetic, fastArithmetic, f32 } from './float32.js';

const edge = (from, to, toPort) => ({ from, to, toPort });
const next = (from, to) => ({ from, fromPort: 'next', to });
const branch = (from, port, to) => ({ from, fromPort: port, to });

const standardStat = {
  id: 'Graph.Formula.StandardStat',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'flat', op: 'LoadChannelSum', channel: 'flat' }, { id: 'add', op: 'AddFloat' },
    { id: 'pct', op: 'LoadChannelSum', channel: 'pct_add' }, { id: 'one', op: 'ConstFloat', floatValue: 1 }, { id: 'pctTotal', op: 'AddFloat' },
    { id: 'mul', op: 'LoadChannelProduct', channel: 'mul' }, { id: 'scaled', op: 'MulFloat' }, { id: 'result', op: 'MulFloat' },
  ],
  valueEdges: [
    edge('base', 'add', 'a'), edge('flat', 'add', 'b'), edge('pct', 'pctTotal', 'a'), edge('one', 'pctTotal', 'b'),
    edge('add', 'scaled', 'a'), edge('pctTotal', 'scaled', 'b'), edge('scaled', 'result', 'a'), edge('mul', 'result', 'b'),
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

const lowHealthAttack = {
  id: 'Graph.Formula.LowHealthAttack', entry: 'base',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'hp', op: 'LoadSelfAttribute', attribute: 'Health' },
    { id: 'half', op: 'ConstFloat', floatValue: 50 }, { id: 'low', op: 'CompareLtFloat' },
    { id: 'br', op: 'BranchBool' }, { id: 'bonus', op: 'ConstFloat', floatValue: 30 }, { id: 'addBonus', op: 'AddFloat' },
    { id: 'retBonus', op: 'HaltReturnFloat' }, { id: 'retBase', op: 'HaltReturnFloat' },
  ],
  controlEdges: [
    next('base', 'hp'), next('hp', 'half'), next('half', 'low'), next('low', 'br'), branch('br', 'true', 'bonus'),
    next('bonus', 'addBonus'), next('addBonus', 'retBonus'), branch('br', 'false', 'retBase'),
  ],
  valueEdges: [
    edge('hp', 'low', 'a'), edge('half', 'low', 'b'), edge('low', 'br', 'condition'),
    edge('base', 'addBonus', 'a'), edge('bonus', 'addBonus', 'b'), edge('addBonus', 'retBonus', 'value'), edge('base', 'retBase', 'value'),
  ],
};

const perStack = {
  id: 'Graph.Formula.PerStack', entry: 'count',
  nodes: [
    { id: 'count', op: 'GetSelfTagCount', tag: 'Status.Active' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' }, { id: 'stack', op: 'LoadEffectStack' }, { id: 'ten', op: 'ConstFloat', floatValue: 10 },
    { id: 'scaled', op: 'MulFloat' }, { id: 'bonus', op: 'LoadConfigFloat', configKey: 'bonus' }, { id: 'total', op: 'AddFloat' },
    { id: 'br', op: 'BranchBool' }, { id: 'ret', op: 'HaltReturnFloat' }, { id: 'skip', op: 'HaltSkip' },
  ],
  controlEdges: [
    next('count', 'zero'), next('zero', 'has'), next('has', 'stack'), next('stack', 'ten'), next('ten', 'scaled'),
    next('scaled', 'bonus'), next('bonus', 'total'), next('total', 'br'), branch('br', 'true', 'ret'), branch('br', 'false', 'skip'),
  ],
  valueEdges: [
    edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('stack', 'scaled', 'a'), edge('ten', 'scaled', 'b'),
    edge('scaled', 'total', 'a'), edge('bonus', 'total', 'b'), edge('has', 'br', 'condition'), edge('total', 'ret', 'value'),
  ],
};

const perStrength = {
  id: 'Graph.Formula.PerStrength', entry: 'stack',
  nodes: [
    { id: 'stack', op: 'LoadEffectStack' }, { id: 'str', op: 'LoadSelfAttribute', attribute: 'Strength' },
    { id: 'mul', op: 'MulFloat' }, { id: 'ret', op: 'HaltReturnFloat' },
  ],
  controlEdges: [next('stack', 'str'), next('str', 'mul'), next('mul', 'ret')],
  valueEdges: [edge('stack', 'mul', 'a'), edge('str', 'mul', 'b'), edge('mul', 'ret', 'value')],
};

const crossedToZero = {
  id: 'Graph.Validation.CrossedToZero', kind: 'Validation',  nodes: [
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

const STAT_CHANNELS = { flat: {}, pct_add: {}, mul: {} };
const table = {
  AttackPower: { mode: 'Computed', channels: STAT_CHANNELS, calcGraph: 'Graph.Formula.StandardStat', variants: { Warrior: 'Graph.Formula.AttackFromStrength' } },
  Health: {
    mode: 'Direct',
    constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' }, clampGraph: 'Graph.Formula.UndyingClamp' },
    events: { onChange: 'Event.Attr.HealthChanged', rules: { Fatal: { conditionGraph: 'Graph.Validation.CrossedToZero', eventTag: 'Event.Unit.Fatal' } } },
  },
  MaxHealth: { mode: 'Computed', channels: STAT_CHANNELS, calcGraph: 'Graph.Formula.StandardStat' },
  Rage: { mode: 'Computed', calcGraph: 'Graph.Formula.LowHealthAttack' },
  Strength: { mode: 'Computed', channels: STAT_CHANNELS, calcGraph: 'Graph.Formula.StandardStat' },
};
const graphs = {
  [standardStat.id]: standardStat, [attackFromStrength.id]: attackFromStrength, [perStack.id]: perStack,
  [perStrength.id]: perStrength,
  [crossedToZero.id]: crossedToZero, [undyingClamp.id]: undyingClamp, [lowHealthAttack.id]: lowHealthAttack,
};

function setup(options = {}) {
  const schema = compileDefinitions(table, graphs, options);
  const world = createWorld(schema, 4);
  const e = 0;
  spawnEntity(world, e);
  initBase(world, e, [60, 100, 100, 10, 5]);
  recomputeDirty(world, true);
  resetStats(world);
  const id = (name) => schema.ids.get(name);
  const channel = (attr, name) => schema.channelNames[id(attr)].indexOf(name);
  return { schema, world, e, id, channel };
}

test('数值型属性挂上 Buff 后 Current 反映通道贡献', () => {
  const { world, e, id, channel } = setup();
  const slot = addContribution(world, e, id('AttackPower'), channel('AttackPower', 'flat'), 20);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 80);
  removeContribution(world, e, slot);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60);
});

test('直写按当前已结算的上限钳制', () => {
  const { world, e, id } = setup();
  assert.equal(writeCurrent(world, e, id('Health'), 150), 100);
  assert.equal(writeCurrent(world, e, id('Health'), -5), 0);
  assert.equal(addCurrent(world, e, id('Health'), -30), 0);
  assert.equal(addCurrent(world, e, id('Health'), 75), 75);
  assert.equal(addCurrent(world, e, id('Health'), 75), 100);
});

test('上限变化时同一拍重新钳制直写属性', () => {
  const { world, e, id, channel } = setup();
  writeCurrent(world, e, id('Health'), 100);
  world.changeCount = 0;
  const slot = addContribution(world, e, id('MaxHealth'), channel('MaxHealth', 'flat'), 50);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('MaxHealth')), 150);
  assert.equal(writeCurrent(world, e, id('Health'), 130), 130);
  removeContribution(world, e, slot);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('MaxHealth')), 100);
  assert.equal(readCurrent(world, e, id('Health')), 100);
});

test('同拍先抬上限再回血：回血按抬之前的上限截断，这是写明的合同', () => {
  const { world, e, id, channel } = setup();
  writeCurrent(world, e, id('Health'), 10);
  addContribution(world, e, id('MaxHealth'), channel('MaxHealth', 'flat'), 50);
  assert.equal(writeCurrent(world, e, id('Health'), 130), 100);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('MaxHealth')), 150);
  assert.equal(readCurrent(world, e, id('Health')), 100);
});

test('只有被标脏的属性才重算', () => {
  const { world, e, id, channel } = setup();
  addContribution(world, e, id('AttackPower'), channel('AttackPower', 'flat'), 1);
  recomputeDirty(world);
  assert.equal(world.stats.recomputedAttributes, 1);
  assert.equal(world.stats.recomputedEntities, 1);

  resetStats(world);
  setBase(world, e, id('Strength'), 8);
  recomputeDirty(world);
  // Strength 自己，加上把 Strength 的变体并进依赖的 AttackPower（默认公式不读它，值不变但会重算一遍）。
  assert.equal(world.stats.recomputedAttributes, 2);
  assert.equal(readCurrent(world, e, id('Strength')), 8);
});

test('读直写属性的计算属性在直写后重算', () => {
  const { world, e, id } = setup();
  assert.equal(readCurrent(world, e, id('Rage')), 10);
  writeCurrent(world, e, id('Health'), 40);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('Rage')), 40);
});

test('变体：选了 Warrior 之后攻击力吃力量', () => {
  const { world, e, id } = setup();
  setVariant(world, e, id('AttackPower'), 'Warrior');
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60 + 2 * 5);
  setBase(world, e, id('Strength'), 7);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60 + 2 * 7);
  setVariant(world, e, id('AttackPower'), null);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60);
});

test('Live 贡献每次重算都跑图，HaltSkip 时不计入通道', () => {
  const { world, e, id, channel, schema } = setup({ magnitudeGraphIds: ['Graph.Formula.PerStack'] });
  const program = schema.magnitudePrograms.get('Graph.Formula.PerStack');
  assert.deepEqual(program.configKeys, ['bonus']);
  const active = schema.tags.paths.indexOf('Status.Active');
  const slot = addContribution(world, e, id('AttackPower'), channel('AttackPower', 'flat'), { program, stack: 3, config: [7] });
  // 没有激活标签：图走 HaltSkip，这条贡献不计入通道。
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60);
  setTagCount(world, e, active, 1);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60 + 3 * 10 + 7);
  updateContribution(world, e, slot, { stack: 2, config: [7] });
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60 + 27);
  setTagCount(world, e, active, 0);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('AttackPower')), 60);
});

test('Live 贡献读其他属性：那个属性变了，贡献在同一拍里追上', () => {
  const { world, e, id, channel, schema } = setup({ magnitudeGraphIds: ['Graph.Formula.PerStrength'] });
  const program = schema.magnitudePrograms.get('Graph.Formula.PerStrength');
  // MaxHealth 的公式不读 Strength，两者之间没有静态依赖边，MaxHealth 又排在拓扑序最前面。
  addContribution(world, e, id('MaxHealth'), channel('MaxHealth', 'flat'), { program, stack: 2 });
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('MaxHealth')), 100 + 2 * 5);
  resetStats(world);
  setBase(world, e, id('Strength'), 8);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('MaxHealth')), 100 + 2 * 8);
  assert.equal(world.stats.recomputedEntities, 2);
});

test('依赖标签的钳制图在标签变化后重新生效', () => {
  const { world, e, id, schema } = setup();
  const undying = schema.tags.paths.indexOf('Status.Undying');
  setTagCount(world, e, undying, 1);
  assert.equal(writeCurrent(world, e, id('Health'), -30), 1);
  // 标签没了：保底失效，再一次致死伤害照常归零。
  setTagCount(world, e, undying, 0);
  recomputeDirty(world);
  assert.equal(writeCurrent(world, e, id('Health'), -30), 0);
  // 标签回来：保底恢复。
  setTagCount(world, e, undying, 1);
  recomputeDirty(world);
  assert.equal(readCurrent(world, e, id('Health')), 1);
});

test('写错模式、非有限值、未知通道都失败关闭', () => {
  const { world, e, id, channel } = setup();
  assert.throws(() => setBase(world, e, id('Health'), 50), (error) => error.code === 'GAS.ATTR.ERR.WriteBaseOnDirect');
  assert.throws(() => writeCurrent(world, e, id('AttackPower'), 5), (error) => error.code === 'GAS.ATTR.ERR.WriteCurrentOnComputed');
  assert.throws(() => setBase(world, e, id('AttackPower'), Infinity), (error) => error.code === 'GAS.ATTR.ERR.NonFinite');
  assert.throws(() => writeCurrent(world, e, id('Health'), NaN), (error) => error.code === 'GAS.ATTR.ERR.NonFinite');
  assert.throws(() => addContribution(world, e, id('Health'), 0, 5), (error) => error.code === 'GAS.ATTR.ERR.ContributionOnDirect');
  assert.throws(() => addContribution(world, e, id('AttackPower'), 9, 5), (error) => error.code === 'GAS.ATTR.ERR.UnknownChannel');
  assert.throws(() => setVariant(world, e, id('Strength'), 'Mage'), (error) => error.code === 'GAS.ATTR.ERR.NoVariants');
  assert.throws(() => setVariant(world, e, id('AttackPower'), 'Mage'), (error) => error.code === 'GAS.ATTR.ERR.UnknownVariant');
  assert.throws(() => setTagCount(world, e, 0, -1), (error) => error.code === 'GAS.WORLD.ERR.TagCountOutOfRange');
  assert.throws(() => writeCurrent(world, 99, id('Health'), 1), (error) => error.code === 'GAS.WORLD.ERR.EntityOutOfRange');
  assert.equal(channel('AttackPower', 'flat'), 0);
});

test('贡献槽位用尽时失败关闭', () => {
  const { world, e, id, channel } = setup({ });
  const small = createWorld(world.schema, 1, { maxContributionsPerEntity: 2 });
  spawnEntity(small, 0);
  const flat = channel('AttackPower', 'flat');
  addContribution(small, 0, id('AttackPower'), flat, 1);
  addContribution(small, 0, id('AttackPower'), flat, 2);
  assert.throws(() => addContribution(small, 0, id('AttackPower'), flat, 3), (error) => error.code === 'GAS.WORLD.ERR.ContributionsExhausted');
});

test('事件：每次变化发一次 onChange，阈值规则只在跨越的那一拍为真', () => {
  const { world, e, id, schema } = setup();
  const fired = [];
  const emit = (entity, attrId, old, value, eventTag, rule) => fired.push([entity, schema.names[attrId], old, value, eventTag, rule]);
  const step = () => { recomputeDirty(world); dispatchEvents(world, emit); };

  writeCurrent(world, e, id('Health'), 30);
  step();
  writeCurrent(world, e, id('Health'), 0);
  step();
  writeCurrent(world, e, id('Health'), 0);
  step();
  writeCurrent(world, e, id('Health'), 20);
  step();

  assert.deepEqual(fired, [
    [e, 'Health', 100, 30, 'Event.Attr.HealthChanged', null],
    [e, 'Health', 30, 0, 'Event.Attr.HealthChanged', null],
    [e, 'Health', 30, 0, 'Event.Unit.Fatal', 'Fatal'],
    [e, 'Health', 0, 20, 'Event.Attr.HealthChanged', null],
  ]);
  assert.equal(world.changeCount, 0);
});

test('静默重算把值算出来但不记录变化', () => {
  const { world, e, id, channel } = setup();
  addContribution(world, e, id('AttackPower'), channel('AttackPower', 'flat'), 5);
  recomputeDirty(world, true);
  assert.equal(readCurrent(world, e, id('AttackPower')), 65);
  assert.equal(world.changeCount, 0);
});

test('consumeChanges 取走全部变化并清空', () => {
  const { world, e, id } = setup();
  writeCurrent(world, e, id('Health'), 50);
  const seen = [];
  consumeChanges(world, (entity, attrId, old, value) => seen.push([entity, attrId, old, value]));
  assert.deepEqual(seen, [[e, id('Health'), 100, 50]]);
  assert.equal(world.changeCount, 0);
});

test('严格模式的结果与手算的 float32 一致，快速模式在整数输入下与之一致', () => {
  const strict = setup({ arithmetic: strictArithmetic });
  const fast = setup({ arithmetic: fastArithmetic });
  for (const ctx of [strict, fast]) {
    addContribution(ctx.world, ctx.e, ctx.id('AttackPower'), ctx.channel('AttackPower', 'pct_add'), 0.5);
    recomputeDirty(ctx.world);
  }
  assert.equal(readCurrent(strict.world, strict.e, strict.id('AttackPower')), 90);
  assert.equal(readCurrent(fast.world, fast.e, fast.id('AttackPower')), 90);

  const expected = strictArithmetic.add(f32(7.3), f32(2.6));
  setBase(strict.world, strict.e, strict.id('Strength'), f32(7.3));
  addContribution(strict.world, strict.e, strict.id('Strength'), strict.channel('Strength', 'flat'), f32(2.6));
  recomputeDirty(strict.world);
  assert.equal(readCurrent(strict.world, strict.e, strict.id('Strength')), expected);
});

test('稳态重算不分配', () => {
  const { world, e, id, channel } = setup();
  const flat = channel('AttackPower', 'flat');
  let slot = addContribution(world, e, id('AttackPower'), flat, 1);
  for (let i = 0; i < 2000; i++) {
    updateContribution(world, e, slot, i % 7);
    recomputeDirty(world);
    world.changeCount = 0;
  }
  if (!global.gc) return;
  global.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 20000; i++) {
    updateContribution(world, e, slot, i % 7);
    recomputeDirty(world);
    // 每拍都要有人取走变化，这里直接清空，模拟派发之后的状态。
    world.changeCount = 0;
  }
  global.gc();
  const growth = process.memoryUsage().heapUsed - before;
  assert.ok(growth < 256 * 1024, `堆增长 ${growth} 字节，超过 256KB`);
});
