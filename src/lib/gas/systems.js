/**
 * 系统生成。每个属性一个「系统」：一段生成的 JavaScript，一次调用把这个属性全部待重算的实体整批算完。
 *
 * 这是和逐实体派发的根本区别。原来的做法是每个实体调一次函数，在函数里扫拓扑序、查脏标记、逐条执行闭包；
 * 现在聚合器按拓扑序逐个属性调用系统，系统内部是一个循环，循环体是这个属性专属的直线代码：
 * 折叠通道、算公式、过约束、记录变化、把下游属性标脏。没有逐实体的函数调用，没有逐指令的间接调用。
 *
 * 两条路径，语义逐位相同：
 *   - 特化：公式图被编成表达式，直接长在循环里。
 *   - 通用：公式图编不了（带 Jump 或中途汇合）时，循环体里折叠到 folds 缓冲，再调用闭包版的图。
 */
import { emitFormula, emitFunction, codegenAvailable, compileGenerated } from './codegen.js';
import { FORMULA_SKIP } from './formulaCompiler.js';
import { MODE_COMPUTED, MODE_DIRECT } from './modes.js';

const STAT_INIT = { s: '0', p: '1', i: '1', n: 'Infinity', x: '-Infinity', c: '0' };
const PARAMS = ['W', 'n', 'passId', 'lb', 'FR', 'SKIP', 'views', 'S'];
const FOLD_STRIDE = 6;

const indent = (lines, depth) => lines.map((line) => `${'  '.repeat(depth)}${line}`);

/** 每个实体一份切片视图，第一次访问时创建，之后复用。 */
export function entityViews(world, e) {
  let views = world.views[e];
  if (views === undefined) {
    const from = e * world.attrCount;
    const tagFrom = e * world.tagCount;
    views = world.views[e] = {
      base: world.base.subarray(from, from + world.attrCount),
      current: world.current.subarray(from, from + world.attrCount),
      tags: world.tagCounts.subarray(tagFrom, tagFrom + world.tagCount),
    };
  }
  return views;
}

const PROLOGUE = [
  '"use strict";',
  'const A = W.attrCount, cap = W.capacity, C = W.contrib, U = W.contribUsed, MC = W.maxContrib, M = W.contribMeta;',
  'const BASE = W.base, CUR = W.current, TAG = W.tagCounts, TN = W.tagCount, VR = W.variant;',
  'const DL = W.dirtyList, DC = W.dirtyCount, Q = W.dirtyQueued, PE = W.passEntity, LP = W.livePrograms;',
  'const CE = W.changeEntity, CA = W.changeAttr, CO = W.changeOld, CN = W.changeNew, REC = W.recording, ST = W.stats, PROGS = S.programs;',
];

const LOOP_HEAD = [
  'let chn = W.changeCount, live = 0, done = 0;',
  'for (let k = 0; k < n; k++) {',
  '  const e = DL[lb + k];',
  '  if (Q[q0 + e] === 0) continue;',
  '  const o = e * A, cs = e * MC * 4, cu = cs + U[e] * 4;',
];

const LOOP_TAIL = [
  '}',
  'ST.recomputedAttributes += done; ST.liveRuns += live; W.changeCount = chn;',
  'if (chn > CE.length) W.fail("GAS.WORLD.ERR.ChangeOverflow", "一次结算里的属性变化条数超过了容量。");',
];

// Live 贡献：每次都跑幅度图。liveFn 是幅度图的执行入口，能编的用生成版，编不了的用闭包版，签名相同。
// 这段在槽位循环里，continue 跳过的是当前槽位。
const LIVE_CALL = [
  'v = LP[C[i + 3]].liveFn(W, e, i); live++;',
  'if (v === SKIP) continue;',
];

const foldUpdate = (name, stat, strict) => {
  if (stat === 's') return `${name} = FR(${name} + v);`;
  if (stat === 'p') return `${name} = FR(${name} * v);`;
  if (stat === 'i') return `${name} = FR(${name} * ${strict ? 'FR(1 - v)' : '(1 - v)'});`;
  // 最小值和最大值存入时也舍入一次：Live 幅度在快速模式下可能带回没舍入的双精度值。
  if (stat === 'n') return `if (v < ${name}) ${name} = FR(v);`;
  if (stat === 'x') return `if (v > ${name}) ${name} = FR(v);`;
  return `${name}++;`;
};

function constraints(bound) {
  const lines = [];
  if (bound.hasMax) lines.push(bound.maxAttr >= 0 ? `  out = Math.min(out, CUR[o + ${bound.maxAttr}]);` : `  out = Math.min(out, ${bound.maxValue});`);
  if (bound.hasMin) lines.push(bound.minAttr >= 0 ? `  out = Math.max(out, CUR[o + ${bound.minAttr}]);` : `  out = Math.max(out, ${bound.minValue});`);
  return lines;
}

function propagate(dependents) {
  return [
    '  Q[q0 + e] = 0; done++;',
    '  if (PE[e] !== passId) { PE[e] = passId; ST.recomputedEntities++; }',
    '  if (out !== old) {',
    '    CUR[o + ATTR] = out;',
    '    if (REC) { CE[chn] = e; CA[chn] = ATTR; CO[chn] = old; CN[chn] = out; chn++; }',
    ...Array.from(dependents, (d) => `    if (Q[${d} * cap + e] === 0) { Q[${d} * cap + e] = 1; DL[${d} * cap + DC[${d}]++] = e; }`),
    '    for (let i = cs; i < cu; i += 4) {',
    '      if (C[i + 2] !== 2 || LP[C[i + 3]].deps.attributes.indexOf(ATTR) < 0) continue;',
    '      const da = C[i];',
    '      if (Q[da * cap + e] === 0) { Q[da * cap + e] = 1; DL[da * cap + DC[da]++] = e; }',
    '    }',
    '  }',
  ];
}

// float32 能表示的最大数。快速模式的中间量是双精度，结果可能超出 float32 范围却仍是有限的双精度数，
// 写进属性存储时会变成无穷大，所以这里按 float32 的范围判。
const FLOAT32_MAX = '3.4028234663852886e38';
const nonFinite = (name) => `  if (!Number.isFinite(out) || out > ${FLOAT32_MAX} || out < -${FLOAT32_MAX}) W.fail("GAS.ATTR.ERR.NonFiniteResult", "属性 ${name} 在实体 " + e + " 上算出了非有限值。");`;

// 槽位循环的公共开头：跳过别的属性和空槽，取出这条贡献的值。
const SLOT_LOOP_OPEN = ['  for (let i = cs; i < cu; i += 4) {', '    if (C[i] !== ATTR || C[i + 2] === 0) continue;', '    let v;', '    if (C[i + 2] === 1) v = C[i + 3];', '    else {'];

function foldLines(plan, strict) {
  const byChannel = new Map();
  for (const accumulator of plan.accumulators) {
    if (!byChannel.has(accumulator.channel)) byChannel.set(accumulator.channel, []);
    byChannel.get(accumulator.channel).push(accumulator);
  }
  const lines = [`  let ${plan.accumulators.map((a) => `${a.name} = ${STAT_INIT[a.stat]}`).join(', ')};`, ...SLOT_LOOP_OPEN, ...indent(LIVE_CALL, 3), '    }', '    const ch = C[i + 1];'];
  let first = true;
  for (const [channel, accumulators] of byChannel) {
    lines.push(`    ${first ? 'if' : 'else if'} (ch === ${channel}) {`);
    for (const accumulator of accumulators) lines.push(`      ${foldUpdate(accumulator.name, accumulator.stat, strict)}`);
    lines.push('    }');
    first = false;
  }
  lines.push('  }');
  return lines;
}

function genericFoldLines(strict) {
  const oneMinus = strict ? 'FR(1 - v)' : '(1 - v)';
  return [
    ...SLOT_LOOP_OPEN, ...indent(LIVE_CALL, 3), '    }',
    `    const b = C[i + 1] * ${FOLD_STRIDE};`,
    `    F2[b] = FR(F2[b] + v); F2[b + 1] = FR(F2[b + 1] * v); F2[b + 2] = FR(F2[b + 2] * ${oneMinus});`,
    '    if (v < F2[b + 3]) F2[b + 3] = v; if (v > F2[b + 4]) F2[b + 4] = v; F2[b + 5]++;',
    '  }',
  ];
}

function buildComputed(schema, attrId, specialize) {
  const name = schema.names[attrId];
  const list = schema.variantLists[attrId];
  const programs = list ? [schema.calc[attrId].program, ...list.programs] : [schema.calc[attrId].program];
  const bound = schema.constraints[attrId];
  const dependents = schema.attrConsumers[attrId];
  const strict = schema.arithmetic.strict;

  let plan = null;
  if (specialize) {
    const accumulators = new Map();
    const add = (channel, stat) => {
      const key = `${channel}:${stat}`;
      if (!accumulators.has(key)) accumulators.set(key, { name: `k${channel}${stat}`, channel, stat });
      return `k${channel}${stat}`;
    };
    const naming = {
      attrBase: () => 'BASE[Bo]',
      // 最小值和最大值在通道里没有贡献时读成 0，所以要同时数条数。
      channel: (channel, stat) => (stat === 'n' || stat === 'x' ? `(${add(channel, 'c')} === 0 ? 0 : ${add(channel, stat)})` : add(channel, stat)),
      selfCurrent: (attribute) => `CUR[o + ${attribute}]`,
      selfBase: (attribute) => `BASE[o + ${attribute}]`,
      tag: (tag) => `TAG[e * TN + ${tag}]`,
      proposed: () => 'proposed',
      previous: () => 'previous',
    };
    const bodies = programs.map((program) => emitFormula(program, naming));
    const clamp = bound.clamp ? emitFormula(bound.clamp, naming) : null;
    if (bodies.every(Boolean) && (!bound.clamp || clamp)) plan = { bodies, clamp, accumulators: [...accumulators.values()] };
  }

  const lines = [...PROLOGUE, `const ATTR = ${attrId}, q0 = ATTR * cap;`, ...LOOP_HEAD];
  lines.push('  const old = CUR[o + ATTR];');
  if (plan) {
    lines.push('  const Bo = o + ATTR;');
    if (plan.accumulators.length) lines.push(...foldLines(plan, strict));
    lines.push('  let out;');
    if (plan.bodies.length === 1) {
      lines.push(...indent(plan.bodies[0].statements, 1));
    } else {
      lines.push('  const pick = VR[o + ATTR];');
      plan.bodies.forEach((body, index) => {
        lines.push(index === 0 ? '  if (pick === 0) {' : `  } else if (pick === ${index}) {`);
        lines.push(...indent(body.statements, 2));
      });
      lines.push('  }');
    }
    lines.push(nonFinite(name));
    lines.push(...constraints(bound));
    if (bound.clamp) lines.push('  const proposed = out, previous = old;', ...indent(plan.clamp.statements, 1));
  } else {
    lines.push('  const ctx = W.ctx, vw = views(W, e), F2 = W.folds;');
    lines.push('  ctx.selfBase = vw.base; ctx.selfCurrent = vw.current; ctx.tagCounts = vw.tags; ctx.folds = F2;');
    if (schema.channelCount[attrId] > 0) {
      lines.push(`  for (let c = 0; c < ${schema.channelCount[attrId]}; c++) { const b = c * ${FOLD_STRIDE}; F2[b] = 0; F2[b + 1] = 1; F2[b + 2] = 1; F2[b + 3] = Infinity; F2[b + 4] = -Infinity; F2[b + 5] = 0; }`);
      lines.push(...genericFoldLines(strict));
    }
    lines.push('  ctx.base = BASE[o + ATTR];');
    lines.push('  let out = PROGS[VR[o + ATTR]].run(ctx);');
    lines.push(nonFinite(name));
    lines.push(...constraints(bound));
    if (bound.clamp) lines.push('  ctx.proposed = out; ctx.previous = old; out = S.clamp.run(ctx);');
  }
  lines.push(...propagate(dependents));
  lines.push(...LOOP_TAIL);
  return { fn: compileGenerated(PARAMS, lines.join('\n')), state: { programs, clamp: bound.clamp } };
}

function buildDirect(schema, attrId, specialize) {
  const bound = schema.constraints[attrId];
  const dependents = schema.attrConsumers[attrId];
  let clamp = null;
  if (bound.clamp && specialize) {
    clamp = emitFormula(bound.clamp, {
      attrBase: () => '0', channel: () => '0',
      selfCurrent: (attribute) => `CUR[o + ${attribute}]`,
      selfBase: (attribute) => `BASE[o + ${attribute}]`,
      tag: (tag) => `TAG[e * TN + ${tag}]`,
      proposed: () => 'proposed', previous: () => 'previous',
    });
  }
  const lines = [...PROLOGUE, `const ATTR = ${attrId}, q0 = ATTR * cap;`, ...LOOP_HEAD];
  lines.push('  const old = CUR[o + ATTR];');
  lines.push('  let out = old;');
  lines.push(...constraints(bound));
  if (bound.clamp && clamp) {
    lines.push('  const proposed = out, previous = old;', ...indent(clamp.statements, 1));
  } else if (bound.clamp) {
    lines.push('  const ctx = W.ctx, vw = views(W, e);');
    lines.push('  ctx.selfBase = vw.base; ctx.selfCurrent = vw.current; ctx.tagCounts = vw.tags;');
    lines.push('  ctx.proposed = out; ctx.previous = old; out = S.clamp.run(ctx);');
  }
  lines.push(...propagate(dependents));
  lines.push(...LOOP_TAIL);
  return { fn: compileGenerated(PARAMS, lines.join('\n')), state: { programs: null, clamp: bound.clamp } };
}

/**
 * 给一张 Live 幅度图做执行入口：(W, e, i) → 这条贡献的值，或者 SKIP 表示这次不生效。
 * 生成的版本把图编成带 return 的函数；编不了时在上下文对象上调用闭包版。两条路逐位相同。
 */
export function buildLiveRunner(program, specialize) {
  const fallback = (W, e, i) => {
    const ctx = W.ctx;
    const vw = entityViews(W, e);
    const meta = W.contribMeta;
    const config = W.liveConfig;
    ctx.selfBase = vw.base;
    ctx.selfCurrent = vw.current;
    ctx.tagCounts = vw.tags;
    ctx.folds = W.folds;
    ctx.stackCount = meta[i];
    config[0] = meta[i + 1];
    config[1] = meta[i + 2];
    config[2] = meta[i + 3];
    ctx.config = config;
    return program.run(ctx);
  };
  if (!specialize) return fallback;
  const body = emitFunction(program, {
    selfCurrent: (attribute) => `CUR[o + ${attribute}]`,
    selfBase: (attribute) => `BASE[o + ${attribute}]`,
    tag: (tag) => `TAG[e * TN + ${tag}]`,
    stack: () => 'M[i]',
    config: (key) => `M[i + 1 + ${key}]`,
  });
  if (!body) return fallback;
  const fn = compileGenerated(['W', 'e', 'i', 'SKIP', 'FR'], [
    '"use strict";',
    'const A = W.attrCount, o = e * A, CUR = W.current, BASE = W.base, TAG = W.tagCounts, TN = W.tagCount, M = W.contribMeta, LC = W.liveConfig;',
    ...body.statements,
  ].join('\n'));
  return (W, e, i) => fn(W, e, i, FORMULA_SKIP, Math.fround);
}

/** 给 schema 的每个属性生成系统。specialize 为假时全部走通用路径，用来对拍。 */
export function buildSystems(schema, options = {}) {
  const specialize = options.specialize !== false && codegenAvailable();
  const systems = new Array(schema.count);
  for (let attrId = 0; attrId < schema.count; attrId++) {
    const built = schema.modes[attrId] === MODE_COMPUTED ? buildComputed(schema, attrId, specialize) : buildDirect(schema, attrId, specialize);
    const { fn, state } = built;
    // 每个系统每次调用只多这一层包装，不是每个实体一次。
    systems[attrId] = (world, n, passId, lb) => fn(world, n, passId, lb, Math.fround, FORMULA_SKIP, entityViews, state);
  }
  return systems;
}

export const SYSTEM_PARAMS = PARAMS;
