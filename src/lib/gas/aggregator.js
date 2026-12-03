/**
 * 聚合器。与 C# AttributeAggregatorSystem 同构的运行时核心。
 *
 * - 属性值放在 Float32Array 里，按实体乘属性平铺。
 * - 待重算不是「每个实体一个队列」，而是「每个属性一张实体表」：谁变了就把实体追加进那张表。
 *   重算时按装载期排好的拓扑序逐个属性调用它的系统，系统一次把整张表算完（见 systems.js）。
 * - Computed 属性：先把通道里的贡献折叠成统计量，跑公式图，再过约束，写 Current。
 * - Direct 属性：只在它依赖的边界变化时重新钳制；直写走 writeCurrent，按当前已结算的边界钳制。
 * - 值真的变了才把读它的属性标进各自的表，所以没被牵连的属性完全不会被碰到。
 * - 稳态不分配：视图、折叠缓冲、上下文对象都在建世界时备好。
 */
import { ContractError, issue } from './errors.js';
import { applyConstraints } from './constraints.js';
import { MODE_COMPUTED, MODE_DIRECT } from './definitions.js';
import { entityViews } from './systems.js';
import {
  createEcsWorld,
  registerComponent,
  createEntity,
  destroyEntity,
  isAlive,
} from '../ecs/world.js';
import {
  createAttributeBufferComponent,
  createActiveEffectContainerComponent,
  createTagCountContainerComponent,
  createAttributeDirtyQueue,
} from './components.js';

export { entityViews };

export const CONTRIBUTION_EMPTY = 0;
export const CONTRIBUTION_CONST = 1;
export const CONTRIBUTION_LIVE = 2;
export const MAX_CONFIG_PARAMS = 3;
/** 一个实体同一时间最多记录多少个标签的层数（C# TagCountContainer.CAPACITY）。 */
export const TAG_COUNT_CAPACITY = 16;

// 每条贡献占 4 个槽：[属性编号, 通道下标, 种类, 载荷]。常量贡献的载荷是值，Live 贡献的载荷是程序下标。
const CONTRIBUTION_STRIDE = 4;
// Live 贡献的附带数据：[叠层数, 配置参数 0, 1, 2]。和贡献数组同布局，所以下标可以通用。
const META_STRIDE = 4;
// 最多重算多少轮。静态依赖一遍收敛，多出来的轮数只来自 Live 贡献之间的相互依赖。
const MAX_PASSES = 64;

const fail = (code, message, field_path, fix) => {
  throw new ContractError(code, message, [issue('error', field_path, message, fix)]);
};

/** 把实体句柄（{ id, version, slot }）或裸槽位下标解析为槽位下标；悬空句柄或越界即失败关闭。 */
export function resolveEntitySlot(world, entityOrSlot) {
  if (typeof entityOrSlot === 'object' && entityOrSlot !== null) {
    if (!isAlive(world.ecs, entityOrSlot)) {
      fail('GAS.WORLD.ERR.EntityNotAlive', '实体已销毁或句柄已失效。', 'entity', '先检查 isGasEntityAlive(world, entity)');
    }
    return entityOrSlot.slot;
  }
  if (!Number.isInteger(entityOrSlot) || entityOrSlot < 0 || entityOrSlot >= world.capacity) {
    fail('GAS.WORLD.ERR.EntityOutOfRange', `实体编号 ${entityOrSlot} 超出范围 [0, ${world.capacity})。`, 'entity', '先建足够大的世界');
  }
  return entityOrSlot;
}

const checkAttribute = (world, attrId) => {
  if (!Number.isInteger(attrId) || attrId < 0 || attrId >= world.attrCount) fail('GAS.WORLD.ERR.AttributeOutOfRange', `属性编号 ${attrId} 超出范围。`, 'attribute', '使用 schema 里的编号');
};

export function createWorld(schema, capacity, options = {}) {
  if (!Number.isInteger(capacity) || capacity <= 0) fail('GAS.WORLD.ERR.Capacity', '世界容量必须是正整数。', 'capacity', '传入正整数');
  const maxContrib = options.maxContributionsPerEntity ?? 64;
  const changeCapacity = options.changeCapacity ?? capacity * 8;
  const attrCount = schema.count;
  const tagCount = schema.tags.paths.length;

  const ecs = createEcsWorld(capacity);
  const AttributeBuffer = createAttributeBufferComponent(capacity, attrCount);
  const ActiveEffectContainer = createActiveEffectContainerComponent(capacity, maxContrib, CONTRIBUTION_STRIDE);
  const TagCountContainer = createTagCountContainerComponent(capacity, tagCount);
  const dirtyQueue = createAttributeDirtyQueue(capacity, attrCount);
  registerComponent(ecs, AttributeBuffer);
  registerComponent(ecs, ActiveEffectContainer);
  registerComponent(ecs, TagCountContainer);

  const world = {
    schema,
    ecs,
    components: {
      AttributeBuffer,
      ActiveEffectContainer,
      TagCountContainer,
    },
    dirtyQueue,
    capacity,
    attrCount,
    tagCount,
    maxContrib,
    // 组件底层 TypedArray 的直接别名，供特化批处理系统零开销访问。
    base: AttributeBuffer.base,
    current: AttributeBuffer.current,
    tagCounts: TagCountContainer.tagCounts,
    dirtyList: dirtyQueue.dirtyList,
    dirtyCount: dirtyQueue.dirtyCount,
    dirtyQueued: dirtyQueue.dirtyQueued,
    passEntity: new Int32Array(capacity),
    passId: 0,
    recording: 1,
    contrib: ActiveEffectContainer.contrib,
    contribMeta: ActiveEffectContainer.contribMeta,
    contribUsed: ActiveEffectContainer.contribUsed,
    livePrograms: [],
    liveProgramIndex: new Map(),
    variant: AttributeBuffer.variant,
    folds: new Float32Array(Math.max(1, schema.maxChannels) * 6),
    views: new Array(capacity),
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
  // 生成的系统在失败关闭时调用它。
  world.fail = (code, message) => {
    throw new ContractError(code, message, [issue('error', 'value', message, '按错误码查看对应合同的说明')]);
  };
  return world;
}

export const readBase = (world, e, attrId) => {
  const slot = typeof e === 'object' ? resolveEntitySlot(world, e) : e;
  return world.base[slot * world.attrCount + attrId];
};
export const readCurrent = (world, e, attrId) => {
  const slot = typeof e === 'object' ? resolveEntitySlot(world, e) : e;
  return world.current[slot * world.attrCount + attrId];
};
export const readTagCount = (world, e, tagId) => {
  const slot = typeof e === 'object' ? resolveEntitySlot(world, e) : e;
  return world.tagCounts[slot * world.tagCount + tagId];
};

/** 把实体追加进某个属性的待重算表。不需要重算的属性（没有约束的 Direct）直接跳过。 */
function push(world, e, attrId) {
  if (world.schema.active[attrId] === 0) return;
  const base = attrId * world.capacity;
  if (world.dirtyQueued[base + e] === 0) {
    world.dirtyQueued[base + e] = 1;
    world.dirtyList[base + world.dirtyCount[attrId]++] = e;
  }
}

/** Live 贡献读了哪个属性或标签，是按贡献动态传播的：这里扫一遍实体上的 Live 槽位。 */
function pushLiveDependents(world, e, kind, id) {
  const contrib = world.contrib;
  const start = e * world.maxContrib * CONTRIBUTION_STRIDE;
  for (let s = 0; s < world.contribUsed[e]; s++) {
    const at = start + s * CONTRIBUTION_STRIDE;
    if (contrib[at + 2] !== CONTRIBUTION_LIVE) continue;
    const deps = world.livePrograms[contrib[at + 3]].deps;
    const list = kind === 'attribute' ? deps.attributes : deps.tags;
    if (list.indexOf(id) < 0) continue;
    push(world, e, contrib[at]);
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

/** 通过 bitECS 创建标准 GAS 实体，挂载三大组件并初始化槽位，返回带代际版本号的实体句柄 { id, version, slot }。 */
export function createGasEntity(world) {
  const { AttributeBuffer, ActiveEffectContainer, TagCountContainer } = world.components;
  const entity = createEntity(world.ecs, AttributeBuffer, ActiveEffectContainer, TagCountContainer);
  spawnEntity(world, entity.slot);
  return entity;
}

/** 销毁通过 createGasEntity 创建的实体：清理槽位脏位与贡献，递增代际版本号使旧句柄失效。 */
export function destroyGasEntity(world, entity) {
  if (!isAlive(world.ecs, entity)) return false;
  const slot = entity.slot;
  const from = slot * world.attrCount;
  world.base.fill(0, from, from + world.attrCount);
  world.current.fill(0, from, from + world.attrCount);
  world.variant.fill(0, from, from + world.attrCount);
  if (world.tagCount > 0) {
    const tagFrom = slot * world.tagCount;
    world.tagCounts.fill(0, tagFrom, tagFrom + world.tagCount);
  }
  world.contrib.fill(0, slot * world.maxContrib * CONTRIBUTION_STRIDE, (slot + 1) * world.maxContrib * CONTRIBUTION_STRIDE);
  world.contribUsed[slot] = 0;
  for (let attrId = 0; attrId < world.attrCount; attrId++) {
    world.dirtyQueued[attrId * world.capacity + slot] = 0;
  }
  return destroyEntity(world.ecs, entity);
}

export function isGasEntityAlive(world, entity) {
  return isAlive(world.ecs, entity);
}

/** 新建实体：全部属性清零并标成待重算，下一次 recomputeDirty 会把所有 Computed 属性算出来。 */
export function spawnEntity(world, entityOrSlot) {
  const e = resolveEntitySlot(world, entityOrSlot);
  const from = e * world.attrCount;
  world.base.fill(0, from, from + world.attrCount);
  world.current.fill(0, from, from + world.attrCount);
  world.variant.fill(0, from, from + world.attrCount);
  world.contrib.fill(0, e * world.maxContrib * CONTRIBUTION_STRIDE, (e + 1) * world.maxContrib * CONTRIBUTION_STRIDE);
  world.contribUsed[e] = 0;
  for (let attrId = 0; attrId < world.attrCount; attrId++) push(world, e, attrId);
  return entityViews(world, e);
}

/** 批量写入出生底数，不逐个触发标脏；写完要自己调 recomputeDirty。
 *  Computed 属性把初值写进 Base；Direct 属性的 Current 是持久值，出生时就等于初值。 */
export function initBase(world, entityOrSlot, values) {
  const e = resolveEntitySlot(world, entityOrSlot);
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
export function setBase(world, entityOrSlot, attrId, value) {
  const e = resolveEntitySlot(world, entityOrSlot);
  checkAttribute(world, attrId);
  if (world.schema.modes[attrId] !== MODE_COMPUTED) {
    fail('GAS.ATTR.ERR.WriteBaseOnDirect', `属性 ${world.schema.names[attrId]} 是 Direct，只能写 Current，不能写 Base。`, 'attribute', '改用 writeCurrent，或把属性定义成 Computed');
  }
  world.base[e * world.attrCount + attrId] = finite(world, value, `属性 ${world.schema.names[attrId]} 的 Base`);
  push(world, e, attrId);
}

export function addBase(world, entityOrSlot, attrId, delta) {
  const e = resolveEntitySlot(world, entityOrSlot);
  const arith = world.schema.arithmetic;
  setBase(world, e, attrId, arith.add(readBase(world, e, attrId), arith.const(delta)));
}

/**
 * Direct 属性的直写。按当前已结算的边界立即钳制；值变了就把读它的属性标进待重算表。
 * 对 Computed 属性调用会失败关闭。
 */
export function writeCurrent(world, entityOrSlot, attrId, value) {
  const e = resolveEntitySlot(world, entityOrSlot);
  checkAttribute(world, attrId);
  const schema = world.schema;
  if (schema.modes[attrId] !== MODE_DIRECT) {
    fail('GAS.ATTR.ERR.WriteCurrentOnComputed', `属性 ${schema.names[attrId]} 是 Computed，Current 由聚合器计算，不能直写。`, 'attribute', '改用 setBase，或者给它挂一条通道贡献');
  }
  const views = entityViews(world, e);
  const ctx = world.ctx;
  ctx.selfCurrent = views.current;
  ctx.selfBase = views.base;
  ctx.tagCounts = views.tags;
  const old = views.current[attrId];
  const next = applyConstraints(schema, attrId, finite(world, value, `属性 ${schema.names[attrId]} 的 Current`), old, ctx);
  if (next !== old) {
    views.current[attrId] = next;
    recordChange(world, e, attrId, old, next);
    const consumers = schema.attrConsumers[attrId];
    for (let i = 0; i < consumers.length; i++) push(world, e, consumers[i]);
    pushLiveDependents(world, e, 'attribute', attrId);
  }
  return next;
}

export function addCurrent(world, entityOrSlot, attrId, delta) {
  const e = resolveEntitySlot(world, entityOrSlot);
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
export function addContribution(world, entityOrSlot, attrId, channelIndex, source) {
  const e = resolveEntitySlot(world, entityOrSlot);
  checkAttribute(world, attrId);
  checkChannel(world, attrId, channelIndex);
  const maxContrib = world.maxContrib;
  const start = e * maxContrib * CONTRIBUTION_STRIDE;
  const used = world.contribUsed[e];
  let slot = -1;
  for (let s = 0; s < used; s++) {
    if (world.contrib[start + s * CONTRIBUTION_STRIDE + 2] === CONTRIBUTION_EMPTY) { slot = s; break; }
  }
  if (slot < 0 && used < maxContrib) slot = used;
  if (slot < 0) fail('GAS.WORLD.ERR.ContributionsExhausted', `实体 ${e} 的贡献槽位已满（${maxContrib} 条）。`, 'maxContributionsPerEntity', '建世界时调大，或减少同时生效的修改器');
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
    writeLiveMeta(world, e * maxContrib * META_STRIDE + slot * META_STRIDE, source);
  }
  if (slot >= world.contribUsed[e]) world.contribUsed[e] = slot + 1;
  push(world, e, attrId);
  return slot;
}

/** 改一条已有贡献：常量贡献改值，Live 贡献改叠层或配置参数。 */
export function updateContribution(world, entityOrSlot, slot, source) {
  const e = resolveEntitySlot(world, entityOrSlot);
  const at = e * world.maxContrib * CONTRIBUTION_STRIDE + slot * CONTRIBUTION_STRIDE;
  const kind = world.contrib[at + 2];
  if (kind === CONTRIBUTION_EMPTY) fail('GAS.ATTR.ERR.EmptySlot', `实体 ${e} 的第 ${slot} 号贡献槽位是空的。`, 'slot', '先 addContribution');
  if (kind === CONTRIBUTION_CONST) world.contrib[at + 3] = finite(world, source, '通道贡献');
  else writeLiveMeta(world, e * world.maxContrib * META_STRIDE + slot * META_STRIDE, source);
  push(world, e, world.contrib[at]);
}

export function removeContribution(world, entityOrSlot, slot) {
  const e = resolveEntitySlot(world, entityOrSlot);
  const at = e * world.maxContrib * CONTRIBUTION_STRIDE + slot * CONTRIBUTION_STRIDE;
  if (world.contrib[at + 2] === CONTRIBUTION_EMPTY) return;
  const attrId = world.contrib[at];
  world.contrib.fill(0, at, at + CONTRIBUTION_STRIDE);
  // 末尾的空槽位不再参与扫描。
  const start = at - slot * CONTRIBUTION_STRIDE;
  let used = world.contribUsed[e];
  while (used > 0 && world.contrib[start + (used - 1) * CONTRIBUTION_STRIDE + 2] === CONTRIBUTION_EMPTY) used--;
  world.contribUsed[e] = used;
  push(world, e, attrId);
}

/** 标签计数。变了就把依赖这个标签的属性标进待重算表。 */
export function setTagCount(world, entityOrSlot, tagId, count) {
  const e = resolveEntitySlot(world, entityOrSlot);
  if (!Number.isInteger(tagId) || tagId < 0 || tagId >= world.tagCount) fail('GAS.WORLD.ERR.TagOutOfRange', `标签编号 ${tagId} 超出范围。`, 'tag', '使用 schema 里声明的标签');
  if (!Number.isInteger(count) || count < 0 || count > 65535) fail('GAS.WORLD.ERR.TagCountOutOfRange', `标签计数必须是 [0, 65535] 的整数：${count}`, 'count', '检查计数');
  const views = entityViews(world, e);
  if (views.tags[tagId] === count) return;
  // 与 C# TagCountContainer.CAPACITY 相同：一个实体同一时间最多记录 16 个标签的层数，加不上就失败关闭。
  if (views.tags[tagId] === 0 && count > 0) {
    let used = 0;
    for (let i = 0; i < world.tagCount; i++) if (views.tags[i] > 0) used++;
    if (used >= TAG_COUNT_CAPACITY) {
      fail('GAS.WORLD.ERR.TagCountOverflow', `实体上带计数的标签已有 ${used} 个，加不上「${world.schema.tags.paths[tagId]}」。`, 'tag', `一个实体同一时间最多记录 ${TAG_COUNT_CAPACITY} 个标签的层数；检查是不是有标签该移除而没移除`);
    }
  }
  views.tags[tagId] = count;
  const consumers = world.schema.tags.consumers[tagId];
  for (let i = 0; i < consumers.length; i++) push(world, e, consumers[i]);
  pushLiveDependents(world, e, 'tag', tagId);
}

/** 给某个实体的属性选一个已声明的变体；传 null 回到默认公式。 */
export function setVariant(world, entityOrSlot, attrId, name) {
  const e = resolveEntitySlot(world, entityOrSlot);
  checkAttribute(world, attrId);
  const list = world.schema.variantLists[attrId];
  if (!list) fail('GAS.ATTR.ERR.NoVariants', `属性 ${world.schema.names[attrId]} 没有声明变体。`, 'variant', '先在属性定义里声明 variants');
  const index = name === null || name === undefined ? 0 : list.names.indexOf(name) + 1;
  if (name !== null && name !== undefined && index === 0) fail('GAS.ATTR.ERR.UnknownVariant', `属性 ${world.schema.names[attrId]} 没有变体「${name}」。`, 'variant', `可用的变体：${list.names.join('、')}`);
  world.variant[e * world.attrCount + attrId] = index;
  push(world, e, attrId);
}

/** 剩下多少个（属性, 实体）还没重算。 */
const remaining = (world) => {
  let left = 0;
  for (let a = 0; a < world.attrCount; a++) left += world.dirtyCount[a];
  return left;
};

function runPass(world, singleEntity) {
  const schema = world.schema;
  const cap = world.capacity;
  const topo = schema.topoOrder;
  const counts = world.dirtyCount;
  world.passId = (world.passId + 1) | 0;
  const passId = world.passId;
  if (singleEntity === undefined) {
    for (let t = 0; t < topo.length; t++) {
      const attrId = topo[t];
      const n = counts[attrId];
      if (n === 0) continue;
      counts[attrId] = 0;
      const lb = attrId * cap;
      try {
        schema.systems[attrId](world, n, passId, lb);
      } catch (err) {
        // 对齐 C# AttributeAggregatorSystem 失败回灌合同：抛错实体及之后尚未消费的实体重新回到脏队列。
        let kept = 0;
        for (let k = 0; k < n; k++) {
          const ent = world.dirtyList[lb + k];
          if (world.dirtyQueued[lb + ent] !== 0) {
            world.dirtyList[lb + kept++] = ent;
          }
        }
        counts[attrId] = kept;
        throw err;
      }
    }
    return;
  }
  // 只驱动一个实体：把它放进末尾那一段备用表，逐个属性调用系统。
  const e = singleEntity;
  const lb = world.attrCount * cap;
  world.dirtyList[lb] = e;
  for (let t = 0; t < topo.length; t++) {
    const attrId = topo[t];
    if (world.dirtyQueued[attrId * cap + e] === 0) continue;
    schema.systems[attrId](world, 1, passId, lb);
  }
}

function hasQueued(world, e) {
  const cap = world.capacity;
  for (let a = 0; a < world.attrCount; a++) if (world.dirtyQueued[a * cap + e] !== 0) return true;
  return false;
}

/**
 * 处理完所有属性的待重算表。silent 为真时不记录变化，用于实体出生和读档后的首次收敛：
 * 那一拍只是把派生值算出来，不算状态跃迁，也不该触发事件。
 * 静态依赖保证读的一方排在后面，一遍就收敛；Live 贡献读的属性可能排在它后面，剩下的再排一轮。
 */
export function recomputeDirty(world, silent = false) {
  world.recording = silent ? 0 : 1;
  for (let pass = 0; ; pass++) {
    if (remaining(world) === 0) break;
    if (pass >= MAX_PASSES) fail('GAS.WORLD.ERR.RecomputeOscillation', `重算了 ${MAX_PASSES} 轮仍未收敛，Live 幅度之间可能互相依赖。`, 'calcGraph', '让 Live 幅度只读不在它之后重算的属性');
    runPass(world);
  }
}

/** 重算一个实体里所有待重算的属性，按拓扑序。不影响别的实体。 */
export function recomputeEntity(world, entityOrSlot, silent = false) {
  const e = resolveEntitySlot(world, entityOrSlot);
  world.recording = silent ? 0 : 1;
  for (let pass = 0; ; pass++) {
    if (!hasQueued(world, e)) break;
    if (pass >= MAX_PASSES) fail('GAS.WORLD.ERR.RecomputeOscillation', `实体 ${e} 重算了 ${MAX_PASSES} 轮仍未收敛。`, 'calcGraph', '让 Live 幅度只读不在它之后重算的属性');
    runPass(world, e);
  }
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
