/**
 * 聚合器。与 C# AttributeAggregatorSystem 同构的运行时核心。
 *
 * - 属性值放在 Float32Array 里，按实体乘属性平铺；每个实体的每个属性一个待重算标记。
 * - 重算按装载期排好的拓扑序走：不在待重算集合里的属性直接跳过，值真的变了才把读它的属性标进集合。
 * - Computed 属性：先把通道里的贡献折叠成统计量，跑公式图，再过约束，写 Current。
 * - Direct 属性：只在它依赖的边界变化时重新钳制；直写走 writeCurrent，按当前已结算的边界钳制。
 * - 稳态不分配：视图、折叠缓冲、上下文对象都在建世界时备好。
 */
import { ContractError, issue } from './errors.js';
import { applyConstraints } from './constraints.js';
import { resetFold, foldValue, FOLD_STRIDE } from './channelFold.js';
import { FORMULA_SKIP } from './formulaCompiler.js';
import { MODE_COMPUTED, MODE_DIRECT } from './definitions.js';

export const CONTRIBUTION_EMPTY = 0;
export const CONTRIBUTION_CONST = 1;
export const CONTRIBUTION_LIVE = 2;
export const MAX_CONFIG_PARAMS = 3;

// 每条贡献占 4 个槽：[属性编号, 通道下标, 种类, 载荷]。常量贡献的载荷是值，Live 贡献的载荷是程序下标。
const CONTRIBUTION_STRIDE = 4;
// Live 贡献的附带数据：[叠层数, 配置参数 0, 1, 2]。
const META_STRIDE = 4;
// 一个实体最多连续重算多少轮。静态依赖一遍收敛，多出来的轮数只来自 Live 贡献之间的相互依赖。
const MAX_PASSES = 64;

const fail = (code, message, field_path, fix) => {
  throw new ContractError(code, message, [issue('error', field_path, message, fix)]);
};

const checkEntity = (world, e) => {
  if (!Number.isInteger(e) || e < 0 || e >= world.capacity) fail('GAS.WORLD.ERR.EntityOutOfRange', `实体编号 ${e} 超出范围 [0, ${world.capacity})。`, 'entity', '先建足够大的世界');
};

const checkAttribute = (world, attrId) => {
  if (!Number.isInteger(attrId) || attrId < 0 || attrId >= world.attrCount) fail('GAS.WORLD.ERR.AttributeOutOfRange', `属性编号 ${attrId} 超出范围。`, 'attribute', '使用 schema 里的编号');
};

export function createWorld(schema, capacity, options = {}) {
  if (!Number.isInteger(capacity) || capacity <= 0) fail('GAS.WORLD.ERR.Capacity', '世界容量必须是正整数。', 'capacity', '传入正整数');
  const maxContrib = options.maxContributionsPerEntity ?? 64;
  const changeCapacity = options.changeCapacity ?? capacity * 8;
  const attrCount = schema.count;
  const tagCount = schema.tags.paths.length;
  const world = {
    schema,
    capacity,
    attrCount,
    tagCount,
    maxContrib,
    base: new Float32Array(capacity * attrCount),
    current: new Float32Array(capacity * attrCount),
    tagCounts: new Uint16Array(capacity * tagCount),
    pending: new Uint8Array(capacity * attrCount),
    queued: new Uint8Array(capacity),
    dirty: new Int32Array(capacity),
    dirtyCount: 0,
    contrib: new Float32Array(capacity * maxContrib * CONTRIBUTION_STRIDE),
    contribMeta: new Float32Array(capacity * maxContrib * META_STRIDE),
    // 每个实体实际占用的槽位高水位：重算时只扫到这里，不扫满全部槽位。
    contribUsed: new Uint8Array(capacity),
    livePrograms: [],
    liveProgramIndex: new Map(),
    variant: new Uint8Array(capacity * attrCount),
    folds: new Float32Array(Math.max(1, schema.maxChannels) * FOLD_STRIDE),
    views: new Array(capacity),
    entityPasses: new Uint8Array(capacity),
    liveConfig: new Float32Array(MAX_CONFIG_PARAMS),
    ctx: {
      base: 0, folds: null, selfCurrent: null, selfBase: null, tagCounts: null, config: null,
      proposed: 0, previous: 0, triggerOld: 0, triggerNew: 0, stackCount: 0,
    },
    changeEntity: new Int32Array(changeCapacity),
    changeAttr: new Int32Array(changeCapacity),
    changeOld: new Float32Array(changeCapacity),
    changeNew: new Float32Array(changeCapacity),
    changeCount: 0,
    stats: { recomputedEntities: 0, recomputedAttributes: 0, liveRuns: 0 },
  };
  world.ctx.folds = world.folds;
  return world;
}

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

export const readBase = (world, e, attrId) => world.base[e * world.attrCount + attrId];
export const readCurrent = (world, e, attrId) => world.current[e * world.attrCount + attrId];
export const readTagCount = (world, e, tagId) => world.tagCounts[e * world.tagCount + tagId];

function markPending(world, e, attrId) {
  world.pending[e * world.attrCount + attrId] = 1;
  enqueue(world, e);
}

function markConsumers(world, e, attrId) {
  const consumers = world.schema.attrConsumers[attrId];
  const pendingBase = e * world.attrCount;
  for (let i = 0; i < consumers.length; i++) {
    world.pending[pendingBase + consumers[i]] = 1;
  }
}

/** Live 贡献读了哪个属性或标签，是按贡献动态传播的：这里扫一遍实体上的 Live 槽位。 */
function markLiveDependents(world, e, kind, id) {
  const contrib = world.contrib;
  const start = e * world.maxContrib * CONTRIBUTION_STRIDE;
  let marked = false;
  for (let s = 0; s < world.contribUsed[e]; s++) {
    const at = start + s * CONTRIBUTION_STRIDE;
    if (contrib[at + 2] !== CONTRIBUTION_LIVE) continue;
    const deps = world.livePrograms[contrib[at + 3]].deps;
    const list = kind === 'attribute' ? deps.attributes : deps.tags;
    if (list.indexOf(id) < 0) continue;
    world.pending[e * world.attrCount + contrib[at]] = 1;
    marked = true;
  }
  return marked;
}

function enqueue(world, e) {
  if (world.queued[e] === 0) {
    world.queued[e] = 1;
    world.dirty[world.dirtyCount++] = e;
  }
}

function recordChange(world, e, attrId, old, value) {
  if (world.changeCount >= world.changeEntity.length) {
    fail('GAS.WORLD.ERR.ChangeOverflow', '一次结算里的属性变化条数超过了容量。', 'changeCapacity', '建世界时调大 changeCapacity');
  }
  const i = world.changeCount++;
  world.changeEntity[i] = e;
  world.changeAttr[i] = attrId;
  world.changeOld[i] = old;
  world.changeNew[i] = value;
}

const finite = (world, value, what) => {
  const v = world.schema.arithmetic.const(value);
  if (!Number.isFinite(v)) fail('GAS.ATTR.ERR.NonFinite', `${what} 不是有限数值：${value}`, 'value', '检查公式和配置里的数值');
  return v;
};

/** 新建实体：全部属性清零并标成待重算，下一次 recomputeDirty 会把所有 Computed 属性算出来。 */
export function spawnEntity(world, e) {
  checkEntity(world, e);
  const from = e * world.attrCount;
  world.base.fill(0, from, from + world.attrCount);
  world.current.fill(0, from, from + world.attrCount);
  world.pending.fill(1, from, from + world.attrCount);
  world.variant.fill(0, from, from + world.attrCount);
  world.contrib.fill(0, e * world.maxContrib * CONTRIBUTION_STRIDE, (e + 1) * world.maxContrib * CONTRIBUTION_STRIDE);
  world.contribUsed[e] = 0;
  enqueue(world, e);
  return entityViews(world, e);
}

/** 批量写入出生底数，不逐个触发标脏；写完要自己调 recomputeDirty。
 *  Computed 属性把初值写进 Base；Direct 属性的 Current 是持久值，出生时就等于初值。 */
export function initBase(world, e, values) {
  const views = entityViews(world, e);
  const arith = world.schema.arithmetic;
  for (let attrId = 0; attrId < world.attrCount; attrId++) {
    const v = arith.const(values[attrId] ?? 0);
    if (!Number.isFinite(v)) fail('GAS.ATTR.ERR.NonFinite', `属性 ${world.schema.names[attrId]} 的出生底数不是有限数值。`, 'values', '检查出生数值');
    views.base[attrId] = v;
    if (world.schema.modes[attrId] === MODE_DIRECT) views.current[attrId] = v;
  }
}

/** Computed 属性的永久底数。对 Direct 属性调用会失败关闭。 */
export function setBase(world, e, attrId, value) {
  checkEntity(world, e);
  checkAttribute(world, attrId);
  if (world.schema.modes[attrId] !== MODE_COMPUTED) {
    fail('GAS.ATTR.ERR.WriteBaseOnDirect', `属性 ${world.schema.names[attrId]} 是 Direct，只能写 Current，不能写 Base。`, 'attribute', '改用 writeCurrent，或把属性定义成 Computed');
  }
  world.base[e * world.attrCount + attrId] = finite(world, value, `属性 ${world.schema.names[attrId]} 的 Base`);
  markPending(world, e, attrId);
}

export function addBase(world, e, attrId, delta) {
  const arith = world.schema.arithmetic;
  setBase(world, e, attrId, arith.add(readBase(world, e, attrId), arith.const(delta)));
}

/**
 * Direct 属性的直写。按当前已结算的边界立即钳制；值变了就把读它的属性标成待重算。
 * 对 Computed 属性调用会失败关闭。
 */
export function writeCurrent(world, e, attrId, value) {
  checkEntity(world, e);
  checkAttribute(world, attrId);
  if (world.schema.modes[attrId] !== MODE_DIRECT) {
    fail('GAS.ATTR.ERR.WriteCurrentOnComputed', `属性 ${world.schema.names[attrId]} 是 Computed，Current 由聚合器计算，不能直写。`, 'attribute', '改用 setBase，或者给它挂一条通道贡献');
  }
  const views = entityViews(world, e);
  const ctx = world.ctx;
  ctx.selfCurrent = views.current;
  ctx.selfBase = views.base;
  ctx.tagCounts = views.tags;
  const old = views.current[attrId];
  const next = applyConstraints(world.schema, attrId, finite(world, value, `属性 ${world.schema.names[attrId]} 的 Current`), old, ctx);
  if (next !== old) {
    views.current[attrId] = next;
    recordChange(world, e, attrId, old, next);
    markConsumers(world, e, attrId);
    const liveDependents = markLiveDependents(world, e, 'attribute', attrId);
    if (liveDependents || world.schema.attrConsumers[attrId].length > 0) enqueue(world, e);
  }
  return next;
}

export function addCurrent(world, e, attrId, delta) {
  const arith = world.schema.arithmetic;
  return writeCurrent(world, e, attrId, arith.add(readCurrent(world, e, attrId), arith.const(delta)));
}

function checkChannel(world, attrId, channelIndex) {
  if (world.schema.modes[attrId] !== MODE_COMPUTED) {
    fail('GAS.ATTR.ERR.ContributionOnDirect', `属性 ${world.schema.names[attrId]} 是 Direct，不能挂通道贡献。`, 'attribute', '持续修改器只能指向 Computed 属性');
  }
  if (!Number.isInteger(channelIndex) || channelIndex < 0 || channelIndex >= world.schema.channelCount[attrId]) {
    fail('GAS.ATTR.ERR.UnknownChannel', `属性 ${world.schema.names[attrId]} 没有第 ${channelIndex} 号通道。`, 'channel', '使用属性定义里声明的通道');
  }
}

function writeLiveMeta(world, metaAt, source) {
  const meta = world.contribMeta;
  meta[metaAt] = source.stack ?? 0;
  const config = source.config ?? [];
  if (config.length > MAX_CONFIG_PARAMS) fail('GAS.ATTR.ERR.ConfigOverflow', `Live 贡献最多带 ${MAX_CONFIG_PARAMS} 个配置参数。`, 'config', '减少参数');
  for (let i = 0; i < MAX_CONFIG_PARAMS; i++) meta[metaAt + 1 + i] = i < config.length ? finite(world, config[i], '配置参数') : 0;
}

/**
 * 往某个通道挂一条贡献。source 是数字表示常量；是 { program, stack?, config? } 表示 Live，每次重算都跑一遍图。
 * 返回槽位号，移除时用。
 */
export function addContribution(world, e, attrId, channelIndex, source) {
  checkEntity(world, e);
  checkAttribute(world, attrId);
  checkChannel(world, attrId, channelIndex);
  const start = e * world.maxContrib * CONTRIBUTION_STRIDE;
  const used = world.contribUsed[e];
  let slot = -1;
  for (let s = 0; s < used; s++) {
    if (world.contrib[start + s * CONTRIBUTION_STRIDE + 2] === CONTRIBUTION_EMPTY) { slot = s; break; }
  }
  if (slot < 0 && used < world.maxContrib) slot = used;
  if (slot < 0) fail('GAS.WORLD.ERR.ContributionsExhausted', `实体 ${e} 的贡献槽位已满（${world.maxContrib} 条）。`, 'maxContributionsPerEntity', '建世界时调大，或减少同时生效的修改器');
  const at = start + slot * CONTRIBUTION_STRIDE;
  world.contrib[at] = attrId;
  world.contrib[at + 1] = channelIndex;
  if (typeof source === 'number') {
    world.contrib[at + 2] = CONTRIBUTION_CONST;
    world.contrib[at + 3] = finite(world, source, '通道贡献');
  } else {
    if (!source || typeof source.program?.run !== 'function') fail('GAS.ATTR.ERR.LiveSource', 'Live 贡献必须带 program。', 'program', '传入编译好的幅度图');
    world.contrib[at + 2] = CONTRIBUTION_LIVE;
    // 同一张幅度图只登记一次，之后所有贡献共用同一个下标。
    let programIndex = world.liveProgramIndex.get(source.program);
    if (programIndex === undefined) {
      programIndex = world.livePrograms.push(source.program) - 1;
      world.liveProgramIndex.set(source.program, programIndex);
    }
    world.contrib[at + 3] = programIndex;
    writeLiveMeta(world, e * world.maxContrib * META_STRIDE + slot * META_STRIDE, source);
  }
  if (slot >= world.contribUsed[e]) world.contribUsed[e] = slot + 1;
  markPending(world, e, attrId);
  return slot;
}

/** 改一条已有贡献：常量贡献改值，Live 贡献改叠层或配置参数。 */
export function updateContribution(world, e, slot, source) {
  checkEntity(world, e);
  const at = e * world.maxContrib * CONTRIBUTION_STRIDE + slot * CONTRIBUTION_STRIDE;
  const kind = world.contrib[at + 2];
  if (kind === CONTRIBUTION_EMPTY) fail('GAS.ATTR.ERR.EmptySlot', `实体 ${e} 的第 ${slot} 号贡献槽位是空的。`, 'slot', '先 addContribution');
  if (kind === CONTRIBUTION_CONST) world.contrib[at + 3] = finite(world, source, '通道贡献');
  else writeLiveMeta(world, e * world.maxContrib * META_STRIDE + slot * META_STRIDE, source);
  markPending(world, e, world.contrib[at]);
}

export function removeContribution(world, e, slot) {
  checkEntity(world, e);
  const at = e * world.maxContrib * CONTRIBUTION_STRIDE + slot * CONTRIBUTION_STRIDE;
  if (world.contrib[at + 2] === CONTRIBUTION_EMPTY) return;
  const attrId = world.contrib[at];
  world.contrib.fill(0, at, at + CONTRIBUTION_STRIDE);
  // 末尾的空槽位不再参与扫描。
  const start = at - slot * CONTRIBUTION_STRIDE;
  let used = world.contribUsed[e];
  while (used > 0 && world.contrib[start + (used - 1) * CONTRIBUTION_STRIDE + 2] === CONTRIBUTION_EMPTY) used--;
  world.contribUsed[e] = used;
  markPending(world, e, attrId);
}

/** 标签计数。变了就把依赖这个标签的属性标成待重算。 */
export function setTagCount(world, e, tagId, count) {
  checkEntity(world, e);
  if (!Number.isInteger(tagId) || tagId < 0 || tagId >= world.tagCount) fail('GAS.WORLD.ERR.TagOutOfRange', `标签编号 ${tagId} 超出范围。`, 'tag', '使用 schema 里声明的标签');
  if (!Number.isInteger(count) || count < 0 || count > 65535) fail('GAS.WORLD.ERR.TagCountOutOfRange', `标签计数必须是 [0, 65535] 的整数：${count}`, 'count', '检查计数');
  const views = entityViews(world, e);
  if (views.tags[tagId] === count) return;
  views.tags[tagId] = count;
  const consumers = world.schema.tags.consumers[tagId];
  for (let i = 0; i < consumers.length; i++) markPending(world, e, consumers[i]);
  if (markLiveDependents(world, e, 'tag', tagId)) enqueue(world, e);
}

/** 给某个实体的属性选一个已声明的变体；传 null 回到默认公式。 */
export function setVariant(world, e, attrId, name) {
  checkEntity(world, e);
  checkAttribute(world, attrId);
  const list = world.schema.variantLists[attrId];
  if (!list) fail('GAS.ATTR.ERR.NoVariants', `属性 ${world.schema.names[attrId]} 没有声明变体。`, 'variant', '先在属性定义里声明 variants');
  const index = name === null || name === undefined ? 0 : list.names.indexOf(name) + 1;
  if (name !== null && name !== undefined && index === 0) fail('GAS.ATTR.ERR.UnknownVariant', `属性 ${world.schema.names[attrId]} 没有变体「${name}」。`, 'variant', `可用的变体：${list.names.join('、')}`);
  world.variant[e * world.attrCount + attrId] = index;
  markPending(world, e, attrId);
}

/**
 * 处理完整个脏队列。silent 为真时不记录变化，用于实体出生和读档后的首次收敛：
 * 那一拍只是把派生值算出来，不算状态跃迁，也不该触发事件。
 */
export function recomputeDirty(world, silent = false) {
  while (world.dirtyCount > 0) {
    const e = world.dirty[--world.dirtyCount];
    world.queued[e] = 0;
    recomputeEntity(world, e, silent);
  }
}

/** 重算一个实体里所有待重算的属性，按拓扑序。 */
export function recomputeEntity(world, e, silent = false) {
  const schema = world.schema;
  const arith = schema.arithmetic;
  const ctx = world.ctx;
  const views = entityViews(world, e);
  const base = views.base;
  const current = views.current;
  const pending = world.pending;
  const folds = world.folds;
  const contrib = world.contrib;
  const meta = world.contribMeta;
  const topo = schema.topoOrder;
  const pendingBase = e * world.attrCount;
  const contribStart = e * world.maxContrib * CONTRIBUTION_STRIDE;
  const metaStart = e * world.maxContrib * META_STRIDE;

  ctx.selfBase = base;
  ctx.selfCurrent = current;
  ctx.tagCounts = views.tags;
  world.stats.recomputedEntities++;

  for (let t = 0; t < topo.length; t++) {
    const attrId = topo[t];
    const p = pendingBase + attrId;
    if (pending[p] === 0) continue;
    pending[p] = 0;
    world.stats.recomputedAttributes++;
    const old = current[attrId];
    let value = old;

    if (schema.modes[attrId] === MODE_COMPUTED) {
      for (let c = 0; c < schema.channelCount[attrId]; c++) resetFold(folds, c * FOLD_STRIDE);
      const list = schema.variantLists[attrId];
      const pick = world.variant[p];
      const program = list && pick > 0 ? list.programs[pick - 1] : schema.calc[attrId].program;

      for (let s = 0; s < world.contribUsed[e]; s++) {
        const at = contribStart + s * CONTRIBUTION_STRIDE;
        const kind = contrib[at + 2];
        if (kind === CONTRIBUTION_EMPTY || contrib[at] !== attrId) continue;
        let contribution;
        if (kind === CONTRIBUTION_CONST) {
          contribution = contrib[at + 3];
        } else {
          const m = metaStart + s * META_STRIDE;
          ctx.stackCount = meta[m];
          world.liveConfig[0] = meta[m + 1];
          world.liveConfig[1] = meta[m + 2];
          world.liveConfig[2] = meta[m + 3];
          ctx.config = world.liveConfig;
          contribution = world.livePrograms[contrib[at + 3]].run(ctx);
          world.stats.liveRuns++;
          if (contribution === FORMULA_SKIP) continue;
        }
        foldValue(folds, contrib[at + 1] * FOLD_STRIDE, contribution, arith);
      }

      ctx.base = base[attrId];
      const proposed = program.run(ctx);
      if (!Number.isFinite(proposed)) {
        fail('GAS.ATTR.ERR.NonFiniteResult', `属性 ${schema.names[attrId]} 在实体 ${e} 上算出了非有限值。`, 'calcGraph', `检查公式图 ${program.id}，常见原因是除零`);
      }
      value = applyConstraints(schema, attrId, proposed, old, ctx);
    } else {
      value = applyConstraints(schema, attrId, old, old, ctx);
    }

    if (value !== old) {
      current[attrId] = value;
      if (!silent) recordChange(world, e, attrId, old, value);
      const consumers = schema.attrConsumers[attrId];
      for (let i = 0; i < consumers.length; i++) pending[pendingBase + consumers[i]] = 1;
      markLiveDependents(world, e, 'attribute', attrId);
    }
  }

  // 静态依赖保证读的一方排在后面，一遍就收敛；Live 贡献读的属性可能排在它后面，剩下的再排一轮。
  let remaining = 0;
  for (let a = 0; a < world.attrCount; a++) remaining += pending[pendingBase + a];
  if (remaining === 0) {
    world.entityPasses[e] = 0;
    return;
  }
  if (++world.entityPasses[e] > MAX_PASSES) {
    fail('GAS.WORLD.ERR.RecomputeOscillation', `实体 ${e} 重算了 ${MAX_PASSES} 轮仍未收敛，Live 幅度之间可能互相依赖。`, 'calcGraph', '让 Live 幅度只读不在它之后重算的属性');
  }
  enqueue(world, e);
}

/** 取走自上次以来记录的属性变化，逐条交给 emit(实体, 属性编号, 旧值, 新值)。 */
export function consumeChanges(world, emit) {
  for (let i = 0; i < world.changeCount; i++) {
    emit(world.changeEntity[i], world.changeAttr[i], world.changeOld[i], world.changeNew[i]);
  }
  world.changeCount = 0;
}

export function resetStats(world) {
  world.stats.recomputedEntities = 0;
  world.stats.recomputedAttributes = 0;
  world.stats.liveRuns = 0;
}