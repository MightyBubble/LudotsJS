/**
 * 聚合器基准。量三个场景下每实体的重算耗时和堆增长，给「性能到 C# 水平」一个可比较的起点：
 *   A 全体挂一个 Buff：只有被挂的属性和读它的属性重算
 *   B 全体获得一个标签：依赖这个标签的属性重算
 *   C Live 幅度：每次重算都要跑幅度图
 * 用法：npm run bench            默认一万个实体
 *       node --expose-gc src/lib/gas/bench.js   额外报告堆增长
 * 环境变量 LUDOTS_BENCH_ENTITIES 可改实体数。
 */
import { compileDefinitions } from './definitions.js';
import { fastArithmetic } from './float32.js';
import {
  createWorld, spawnEntity, initBase, addContribution, updateContribution, removeContribution,
  setTagCount, recomputeDirty, resetStats, readCurrent,
} from './aggregator.js';

const ENTITIES = Number(process.env.LUDOTS_BENCH_ENTITIES || 10000);
const ROUNDS = 5;
const COMPUTED_COUNT = 26;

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

function sumOfFive() {
  const nodes = [{ id: 'base', op: 'LoadAttrBase' }];
  const valueEdges = [];
  let previous = 'base';
  for (let i = 0; i < 5; i++) {
    nodes.push({ id: `read${i}`, op: 'LoadSelfAttribute', attribute: `Stat0${i}` });
    nodes.push({ id: `sum${i}`, op: 'AddFloat' });
    valueEdges.push(edge(previous, `sum${i}`, 'a'), edge(`read${i}`, `sum${i}`, 'b'));
    previous = `sum${i}`;
  }
  return { id: 'Graph.Formula.SumOfFive', nodes, valueEdges };
}

const blessedBonus = {
  id: 'Graph.Formula.BlessedBonus',
  nodes: [
    { id: 'base', op: 'LoadAttrBase' }, { id: 'count', op: 'GetSelfTagCount', tag: 'Status.Blessed' },
    { id: 'five', op: 'ConstFloat', floatValue: 5 }, { id: 'bonus', op: 'MulFloat' }, { id: 'result', op: 'AddFloat' },
  ],
  valueEdges: [edge('count', 'bonus', 'a'), edge('five', 'bonus', 'b'), edge('base', 'result', 'a'), edge('bonus', 'result', 'b')],
};

const perStack = {
  id: 'Graph.Formula.PerStack', entry: 'count',
  nodes: [
    { id: 'count', op: 'GetSelfTagCount', tag: 'Status.Blessed' }, { id: 'zero', op: 'ConstFloat', floatValue: 0 },
    { id: 'has', op: 'CompareGtFloat' }, { id: 'stack', op: 'LoadEffectStack' }, { id: 'ten', op: 'ConstFloat', floatValue: 10 },
    { id: 'scaled', op: 'MulFloat' }, { id: 'br', op: 'BranchBool' }, { id: 'ret', op: 'HaltReturnFloat' }, { id: 'skip', op: 'HaltSkip' },
  ],
  controlEdges: [
    next('count', 'zero'), next('zero', 'has'), next('has', 'stack'), next('stack', 'ten'), next('ten', 'scaled'),
    next('scaled', 'br'), branch('br', 'true', 'ret'), branch('br', 'false', 'skip'),
  ],
  valueEdges: [
    edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('stack', 'scaled', 'a'), edge('ten', 'scaled', 'b'),
    edge('has', 'br', 'condition'), edge('scaled', 'ret', 'value'),
  ],
};

const CHANNELS = { flat: {}, pct_add: {}, mul: {} };

function buildSchema() {
  const attributes = {};
  for (let i = 0; i < COMPUTED_COUNT; i++) attributes[`Stat${String(i).padStart(2, '0')}`] = { mode: 'Computed', channels: CHANNELS, calcGraph: 'Graph.Formula.StandardStat' };
  attributes.Stat05 = { mode: 'Computed', channels: CHANNELS, calcGraph: 'Graph.Formula.SumOfFive' };
  attributes.Stat10 = { mode: 'Computed', channels: CHANNELS, calcGraph: 'Graph.Formula.BlessedBonus' };
  attributes.MaxHealth = { mode: 'Computed', channels: CHANNELS, calcGraph: 'Graph.Formula.StandardStat' };
  attributes.Health = { mode: 'Direct', constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' } } };
  const graphs = { [standardStat.id]: standardStat, 'Graph.Formula.SumOfFive': sumOfFive(), [blessedBonus.id]: blessedBonus, [perStack.id]: perStack };
  // LUDOTS_BENCH_GENERIC=1 时走通用的批量路径，用来和生成的特化系统对比。
  const options = { magnitudeGraphIds: ['Graph.Formula.PerStack'], specialize: process.env.LUDOTS_BENCH_GENERIC !== '1' };
  if (process.env.LUDOTS_BENCH_FAST === '1') options.arithmetic = fastArithmetic;
  return compileDefinitions(attributes, graphs, options);
}

function buildWorld(schema) {
  const world = createWorld(schema, ENTITIES);
  const initial = new Float32Array(schema.count);
  for (let e = 0; e < ENTITIES; e++) {
    spawnEntity(world, e);
    for (let a = 0; a < initial.length; a++) initial[a] = 100 + ((e * 7 + a * 13) % 50);
    initBase(world, e, initial);
  }
  // 出生后的第一次收敛是静默的：不算状态跃迁。
  recomputeDirty(world, true);
  return world;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function measure(label, world, run) {
  const times = [];
  for (let round = 0; round < ROUNDS + 1; round++) {
    if (round === 1 && global.gc) global.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    const start = performance.now();
    const undo = run();
    const elapsed = performance.now() - start;
    const attributes = world.stats.recomputedAttributes;
    const liveRuns = world.stats.liveRuns;
    if (global.gc) global.gc();
    const growth = process.memoryUsage().heapUsed - heapBefore;
    undo();
    world.changeCount = 0;
    if (round > 0) times.push({ elapsed, growth, attributes, liveRuns });
  }
  const elapsed = median(times.map((t) => t.elapsed));
  const row = {
    场景: label,
    毫秒每拍: elapsed.toFixed(3),
    微秒每实体: ((elapsed * 1000) / ENTITIES).toFixed(3),
    重算属性数: median(times.map((t) => t.attributes)),
    Live图执行数: median(times.map((t) => t.liveRuns)),
    堆增长KB: global.gc ? (median(times.map((t) => t.growth)) / 1024).toFixed(1) : '未开 --expose-gc',
  };
  return row;
}

const schema = buildSchema();
const id = (name) => schema.ids.get(name);
const channel = (name) => schema.channelNames[id(name)].indexOf('flat');
const world = buildWorld(schema);

const rows = [];

rows.push(measure('A 全体挂一个 Buff', world, () => {
  resetStats(world);
  for (let e = 0; e < ENTITIES; e++) addContribution(world, e, id('Stat00'), channel('Stat00'), 10);
  recomputeDirty(world);
  return () => { for (let e = 0; e < ENTITIES; e++) removeFirst(world, e); recomputeDirty(world); };
}));

const blessed = schema.tags.paths.indexOf('Status.Blessed');
rows.push(measure('B 全体获得一个标签', world, () => {
  resetStats(world);
  for (let e = 0; e < ENTITIES; e++) setTagCount(world, e, blessed, 1);
  recomputeDirty(world);
  return () => { for (let e = 0; e < ENTITIES; e++) setTagCount(world, e, blessed, 0); recomputeDirty(world); };
}));

const liveProgram = schema.magnitudePrograms.get('Graph.Formula.PerStack');
rows.push(measure('C Live 幅度随叠层变化', world, () => {
  resetStats(world);
  for (let e = 0; e < ENTITIES; e++) setTagCount(world, e, blessed, 1);
  for (let e = 0; e < ENTITIES; e++) addContribution(world, e, id('Stat11'), channel('Stat11'), { program: liveProgram, stack: 3 });
  recomputeDirty(world);
  for (let e = 0; e < ENTITIES; e++) updateStack(world, e, 5);
  recomputeDirty(world);
  return () => { for (let e = 0; e < ENTITIES; e++) removeFirst(world, e); for (let e = 0; e < ENTITIES; e++) setTagCount(world, e, blessed, 0); recomputeDirty(world); };
}));

function removeFirst(world, e) {
  const start = e * world.maxContrib * 4;
  for (let s = 0; s < world.maxContrib; s++) {
    if (world.contrib[start + s * 4 + 2] !== 0) { removeContribution(world, e, s); return; }
  }
}

function updateStack(world, e, stack) {
  const start = e * world.maxContrib * 4;
  for (let s = 0; s < world.maxContrib; s++) {
    if (world.contrib[start + s * 4 + 2] === 2) { updateContribution(world, e, s, { stack }); return; }
  }
}

const sample = readCurrent(world, 0, id('Stat00'));
console.log(`LudotsJS 聚合器基准：${ENTITIES} 个实体 × ${schema.count} 个属性（${COMPUTED_COUNT + 2} 个 Computed，1 个 Direct），每拍中位数，${ROUNDS} 轮，${process.env.LUDOTS_BENCH_GENERIC === '1' ? '通用路径' : '特化系统'}`);
console.table(rows);
console.log(`校验：Stat00 = ${sample}，node ${process.version}，${process.platform}/${process.arch}`);
