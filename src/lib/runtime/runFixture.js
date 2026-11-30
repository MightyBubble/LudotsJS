/**
 * 共享夹具运行器。夹具是 JSON 文件，描述「属性定义、图、一串步骤、期望结果」，
 * LudotsJS 在这里跑它们，C# 的测试读同一批文件、按同样的步骤驱动引擎，两边结果必须一致。
 *
 * 夹具里的步骤就是引擎对外暴露的操作：spawn、setBase、write、contribute、update、remove、tag、variant、settle，
 * 然后用 expect、expectEvents、expectRecomputed 断言。float32 精确比较，不容许误差。
 */
import { compileDefinitions } from '../gas/definitions.js';
import {
  createWorld, spawnEntity, initBase, setBase, writeCurrent, addContribution, updateContribution, removeContribution,
  setTagCount, setVariant, recomputeDirty, readCurrent, readBase, resetStats,
} from '../gas/aggregator.js';
import { dispatchEvents } from '../gas/events.js';
import { strictArithmetic, fastArithmetic, f32 } from '../gas/float32.js';
import { ContractError } from '../gas/errors.js';

/** 夹具清单。顺序固定，Node 和浏览器用同一份。 */
export const FIXTURE_NAMES = [
  'stat_buff_flat',
  'strongest_slow',
  'bound_max_reclamp',
  'threshold_edge_once',
  'dirty_pruning',
  'live_magnitude_skip',
  'undying_clamp',
  'variant_selection',
  'float32_rounding',
  'cycle_rejected',
  'channel_undeclared_rejected',
];

export class FixtureFailure extends Error {
  constructor(name, stepIndex, op, detail) {
    super(`夹具「${name}」第 ${stepIndex} 步（${op}）失败：${detail}`);
    this.name = 'FixtureFailure';
    this.fixture = name;
    this.stepIndex = stepIndex;
    this.op = op;
    this.detail = detail;
  }
}

const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node) && typeof window === 'undefined';

/** Live 贡献的配置参数在夹具里按名字写，运行时按幅度图自己的参数表顺序传值。 */
function configValues(program, config) {
  if (!config) return [];
  if (Array.isArray(config)) return config;
  return program.configKeys.map((key) => {
    if (!(key in config)) throw new ContractError('GAS.FIXTURE.ERR.MissingConfig', `幅度图 ${program.id} 需要参数 ${key}。`);
    return config[key];
  });
}

/** 读出全部夹具。Node 下走文件系统，浏览器下走 Vite 的静态导入。 */
export async function loadAllFixtures() {
  if (!isNode) {
    // Vite 在构建期把这行换成静态导入表。
    const modules = import.meta.glob('./fixtures/gas/*.json', { eager: true, import: 'default' });
    return FIXTURE_NAMES.map((name) => {
      const fixture = modules[`./fixtures/gas/${name}.json`];
      if (!fixture) throw new Error(`找不到夹具 ${name}`);
      return fixture;
    });
  }
  const { readFile, readdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const dir = fileURLToPath(new URL('./fixtures/gas/', import.meta.url));
  const files = (await readdir(dir)).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5)).sort();
  const missing = files.filter((name) => !FIXTURE_NAMES.includes(name));
  if (missing.length) throw new Error(`这些夹具文件没有登记到 FIXTURE_NAMES：${missing.join('、')}`);
  return Promise.all(FIXTURE_NAMES.map(async (name) => JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8'))));
}

/**
 * 跑一个夹具。返回 { ok, error }；options.arithmetic 可强制 'strict' 或 'fast'，默认按夹具自己的声明。
 */
export function runFixture(fixture, options = {}) {
  try {
    execute(fixture, options);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error };
  }
}

function execute(fixture, options) {
  const mode = options.arithmetic || fixture.arithmetic || 'strict';
  if (mode === 'both') {
    execute(fixture, { ...options, arithmetic: 'strict' });
    execute(fixture, { ...options, arithmetic: 'fast' });
    return;
  }
  const arith = mode === 'fast' ? fastArithmetic : strictArithmetic;
  const slots = new Map();
  const events = [];
  let schema;
  let world;

  if (fixture.expectCompileError) {
    let thrown = null;
    try {
      schema = compileDefinitions(fixture.attributes, fixture.graphs || {}, { arithmetic: arith, magnitudeGraphIds: fixture.magnitudeGraphs || [] });
    } catch (error) {
      thrown = error;
    }
    if (!thrown) throw new FixtureFailure(fixture.name, -1, 'compile', '期望装载失败，但装载成功了');
    if (!(thrown instanceof ContractError)) throw thrown;
    if (thrown.code !== fixture.expectCompileError.code) throw new FixtureFailure(fixture.name, -1, 'compile', `期望错误码 ${fixture.expectCompileError.code}，实际 ${thrown.code}：${thrown.message}`);
    // 具体原因在问题列表里，标题和列表一起找。
    const text = [thrown.message, ...thrown.issues.map((item) => `${item.field_path}: ${item.message}`)].join('\n');
    for (const fragment of [].concat(fixture.expectCompileError.messageIncludes || [])) {
      if (!text.includes(fragment)) throw new FixtureFailure(fixture.name, -1, 'compile', `错误信息里没有「${fragment}」：${text}`);
    }
    return;
  }

  schema = compileDefinitions(fixture.attributes, fixture.graphs || {}, { arithmetic: arith, magnitudeGraphIds: fixture.magnitudeGraphs || [] });
  world = createWorld(schema, fixture.capacity ?? 4);
  const id = (name) => {
    const attrId = schema.ids.get(name);
    if (attrId === undefined) throw new FixtureFailure(fixture.name, -1, 'setup', `未声明的属性：${name}`);
    return attrId;
  };
  const channelIndex = (attribute, channel) => {
    const index = schema.channelNames[id(attribute)].indexOf(channel);
    if (index < 0) throw new FixtureFailure(fixture.name, -1, 'setup', `属性 ${attribute} 没有通道 ${channel}`);
    return index;
  };
  const tagIndex = (tag) => {
    const index = schema.tags.paths.indexOf(tag);
    if (index < 0) throw new FixtureFailure(fixture.name, -1, 'setup', `没有图读过标签 ${tag}，它不在标签表里`);
    return index;
  };

  const steps = fixture.steps || [];
  let expectedError = null;
  steps.forEach((step, index) => {
    const fail = (detail) => { throw new FixtureFailure(fixture.name, index, step.op, detail); };
    const perform = () => {
      switch (step.op) {
        case 'spawn': {
          spawnEntity(world, step.entity);
          if (step.base) initBase(world, step.entity, Object.keys(step.base).map((name) => step.base[name]));
          // 出生后的首次收敛是静默的：不算状态跃迁，不发事件。
          recomputeDirty(world, true);
          return;
        }
        case 'setBase': setBase(world, step.entity, id(step.attribute), step.value); return;
        case 'write': writeCurrent(world, step.entity, id(step.attribute), step.value); return;
        case 'contribute': {
          let source = step.value;
          if (step.live) {
            const program = schema.magnitudePrograms.get(step.live.graph);
            if (!program) fail(`幅度图没有登记：${step.live.graph}`);
            source = { program, stack: step.live.stack ?? 0, config: configValues(program, step.live.config) };
          }
          const slot = addContribution(world, step.entity, id(step.attribute), channelIndex(step.attribute, step.channel), source);
          if (step.as) slots.set(step.as, slot);
          return;
        }
        case 'update': {
          if (!slots.has(step.slot)) fail(`没有名为 ${step.slot} 的贡献`);
          const entity = step.entity ?? 0;
          if (step.live) {
            const program = schema.magnitudePrograms.get(step.live.graph);
            if (!program) fail(`幅度图没有登记：${step.live.graph}`);
            updateContribution(world, entity, slots.get(step.slot), { stack: step.live.stack ?? 0, config: configValues(program, step.live.config) });
          } else {
            updateContribution(world, entity, slots.get(step.slot), step.value);
          }
          return;
        }
        case 'remove': {
          if (!slots.has(step.slot)) fail(`没有名为 ${step.slot} 的贡献`);
          removeContribution(world, step.entity ?? 0, slots.get(step.slot));
          slots.delete(step.slot);
          return;
        }
        case 'tag': setTagCount(world, step.entity, tagIndex(step.tag), step.count); return;
        case 'variant': setVariant(world, step.entity, id(step.attribute), step.name ?? null); return;
        case 'settle': {
          recomputeDirty(world, false);
          dispatchEvents(world, (entity, attrId, old, value, eventTag, rule) => {
            events.push({ entity, attribute: schema.names[attrId], old, value, eventTag, rule });
          });
          return;
        }
        case 'expect': {
          const actual = step.slot === 'base' ? readBase(world, step.entity, id(step.attribute)) : readCurrent(world, step.entity, id(step.attribute));
          if (actual !== f32(step.current ?? step.base)) fail(`属性 ${step.attribute} 期望 ${step.current ?? step.base}，实际 ${actual}`);
          return;
        }
        case 'expectEvents': {
          const expected = step.events.map((e) => ({ entity: e[0], attribute: e[1], old: f32(e[2]), value: f32(e[3]), eventTag: e[4], rule: e[5] ?? null }));
          if (events.length !== expected.length) fail(`期望 ${expected.length} 条事件，实际 ${events.length} 条：${JSON.stringify(events)}`);
          for (let i = 0; i < expected.length; i++) {
            const a = events[i];
            const b = expected[i];
            if (a.entity !== b.entity || a.attribute !== b.attribute || a.old !== b.old || a.value !== b.value || a.eventTag !== b.eventTag || a.rule !== b.rule) {
              fail(`第 ${i} 条事件期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
            }
          }
          events.length = 0;
          return;
        }
        case 'expectNoEvents': {
          if (events.length) fail(`期望没有事件，实际有 ${events.length} 条：${JSON.stringify(events)}`);
          return;
        }
        case 'expectRecomputed': {
          const attributes = world.stats.recomputedAttributes;
          const entities = world.stats.recomputedEntities;
          if (step.attributes !== undefined && attributes !== step.attributes) fail(`期望重算 ${step.attributes} 个属性，实际 ${attributes}`);
          if (step.entities !== undefined && entities !== step.entities) fail(`期望重算 ${step.entities} 个实体，实际 ${entities}`);
          return;
        }
        case 'resetStats': resetStats(world); return;
        default: fail(`未知步骤 ${step.op}`);
      }
    };

    if (step.op === 'expectError') {
      if (expectedError) throw new FixtureFailure(fixture.name, index, step.op, 'expectError 后面必须紧跟一个会失败的操作');
      expectedError = step;
      return;
    }
    if (expectedError) {
      // 上一条是 expectError：这一条必须以指定的错误码失败。
      try {
        perform();
      } catch (error) {
        if (!(error instanceof ContractError)) throw error;
        if (error.code !== expectedError.code) fail(`期望错误码 ${expectedError.code}，实际 ${error.code}：${error.message}`);
        expectedError = null;
        return;
      }
      fail(`期望以 ${expectedError.code} 失败，但成功了`);
    }
    perform();
  });
  if (expectedError) throw new FixtureFailure(fixture.name, steps.length, 'expectError', '后面没有跟任何操作');
}
