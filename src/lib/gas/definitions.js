/**
 * 属性定义编译。把 GAS/attributes.json 形状的定义表编译成聚合器直接使用的 schema。
 *
 * 每个属性的定义：
 *   {
 *     mode: 'Computed' | 'Direct',
 *     channels?: { [name]: {} },                 仅 Computed
 *     calcGraph?: 'Graph.Formula.X',             仅 Computed，必填
 *     variants?: { [name]: 'Graph.Formula.Y' },  仅 Computed
 *     constraints?: { min?, max?, clampGraph? }, min / max 是 { const } 或 { attribute }
 *     events?: { onChange?: 'Event.Tag', rules?: { [name]: { conditionGraph, eventTag, params? } } }
 *   }
 * 值为 null 的属性表示被后加载的 Mod 取消，跳过。
 *
 * 编译期完成：编号、通道索引、图编译、依赖抽取、拓扑排序。任何问题都收集齐后一次性失败。
 */
import { compileValueGraph, resolveOp } from './formulaCompiler.js';
import { ContractError, issue } from './errors.js';
import { strictArithmetic } from './float32.js';

import { buildSystems, buildLiveRunner } from './systems.js';
import { codegenAvailable } from './codegen.js';
import { MODE_COMPUTED, MODE_DIRECT } from './modes.js';

export { MODE_COMPUTED, MODE_DIRECT };
export const MAX_CHANNELS = 16;

const DEFINITION_KEYS = ['name', 'description', 'defaultBaseValue', 'mode', 'channels', 'calcGraph', 'variants', 'constraints', 'events'];
const CONSTRAINT_KEYS = ['min', 'max', 'clampGraph'];
const EVENT_KEYS = ['onChange', 'rules'];
const RULE_KEYS = ['conditionGraph', 'eventTag', 'params'];

const problem = (field_path, message, fix) => issue('error', field_path, message, fix);
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

const graphPurposeOf = { calc: 'calc', clamp: 'clamp', rule: 'rule' };

/** 递归收集一张图引用到的标签名和图 id，用于在编译前给标签分配稳定编号。 */
function collectTagNames(graph, out) {
  for (const node of (graph && graph.nodes) || []) {
    if (resolveOp(node) === 'GetSelfTagCount' && typeof node.tag === 'string') out.add(node.tag);
  }
}

function findCycle(names, attrDeps) {
  const state = names.map(() => 0);
  const stack = [];
  const visit = (index) => {
    state[index] = 1;
    stack.push(index);
    for (const dep of attrDeps[index]) {
      if (state[dep] === 1) return [...stack.slice(stack.indexOf(dep)), dep];
      if (state[dep] === 0) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    stack.pop();
    state[index] = 2;
    return null;
  };
  for (let index = 0; index < names.length; index++) {
    const found = state[index] === 0 ? visit(index) : null;
    if (found) return found;
  }
  return null;
}

export function compileDefinitions(definitions, graphs = {}, options = {}) {
  const arith = options.arithmetic || strictArithmetic;
  if (!isPlainObject(definitions)) {
    throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', '属性定义表必须是对象。', [problem('attributes', '定义表不是对象', '写成 { 属性名: 定义 } 的形式')]);
  }
  const problems = [];
  const names = Object.keys(definitions).filter((name) => definitions[name] !== null).sort();
  if (names.length === 0) {
    throw new ContractError('GAS.ATTRIBUTES.ERR.Empty', '属性定义表为空。', [problem('attributes', '没有任何属性定义', '至少声明一个属性')]);
  }
  const ids = new Map(names.map((name, index) => [name, index]));
  const tagNames = new Set();
  const eventTagNames = new Set();

  // 一、形状校验。
  names.forEach((name) => {
    const def = definitions[name];
    const path = `attributes.${name}`;
    if (!isPlainObject(def)) { problems.push(problem(path, '属性定义必须是对象', '检查这一条的写法')); return; }
    for (const key of Object.keys(def)) {
      if (!DEFINITION_KEYS.includes(key)) problems.push(problem(`${path}.${key}`, `未知字段 ${key}`, `删掉它，属性定义只接受 ${DEFINITION_KEYS.join('、')}`));
    }
    // 元数据不参与计算，但类型必须正确：显示名和默认初值会进引擎文件，被 HUD 和出生流程读取。
    if (def.name !== undefined && (typeof def.name !== 'string' || !def.name.trim())) problems.push(problem(`${path}.name`, 'name 必须是非空字符串', '填显示名称，或者删掉这个字段'));
    if (def.description !== undefined && typeof def.description !== 'string') problems.push(problem(`${path}.description`, 'description 必须是字符串', '填说明文字，或者删掉这个字段'));
    if (def.defaultBaseValue !== undefined && !isNumber(def.defaultBaseValue)) problems.push(problem(`${path}.defaultBaseValue`, 'defaultBaseValue 必须是有限数值', '填一个数，或者删掉这个字段'));
    if (def.mode !== 'Computed' && def.mode !== 'Direct') { problems.push(problem(`${path}.mode`, 'mode 必须是 Computed 或 Direct', '计算型属性选 Computed，直写型属性选 Direct')); return; }
    if (def.mode === 'Computed') {
      if (typeof def.calcGraph !== 'string' || !def.calcGraph) problems.push(problem(`${path}.calcGraph`, 'Computed 属性必须绑定 calcGraph', '选一张 Formula 图'));
      if (def.channels !== undefined) {
        if (!isPlainObject(def.channels)) problems.push(problem(`${path}.channels`, 'channels 必须是对象', '写成 { 通道名: {} }，用对象才能让别的 Mod 增量覆盖'));
        else {
          const channelNames = Object.keys(def.channels);
          if (channelNames.length > MAX_CHANNELS) problems.push(problem(`${path}.channels`, `通道数 ${channelNames.length} 超过上限 ${MAX_CHANNELS}`, '减少通道'));
          channelNames.forEach((channel) => { if (!isPlainObject(def.channels[channel])) problems.push(problem(`${path}.channels.${channel}`, '通道声明必须是对象', '写成 {} 即可')); });
        }
      }
      if (def.variants !== undefined && !isPlainObject(def.variants)) problems.push(problem(`${path}.variants`, 'variants 必须是对象', '写成 { 变体名: 图 id }'));
    } else {
      for (const key of ['channels', 'calcGraph', 'variants']) {
        if (def[key] !== undefined) problems.push(problem(`${path}.${key}`, `Direct 属性不能有 ${key}`, '只有 Computed 属性有通道和公式'));
      }
    }
    if (def.constraints !== undefined) {
      if (!isPlainObject(def.constraints)) problems.push(problem(`${path}.constraints`, 'constraints 必须是对象', '写成 { min, max, clampGraph }'));
      else for (const key of Object.keys(def.constraints)) {
        if (!CONSTRAINT_KEYS.includes(key)) problems.push(problem(`${path}.constraints.${key}`, `未知字段 ${key}`, '约束只接受 min、max、clampGraph'));
      }
    }
    if (def.events !== undefined) {
      if (!isPlainObject(def.events)) problems.push(problem(`${path}.events`, 'events 必须是对象', '写成 { onChange, rules }'));
      else {
        for (const key of Object.keys(def.events)) {
          if (!EVENT_KEYS.includes(key)) problems.push(problem(`${path}.events.${key}`, `未知字段 ${key}`, '事件只接受 onChange 和 rules'));
        }
        if (def.events.rules !== undefined && !isPlainObject(def.events.rules)) problems.push(problem(`${path}.events.rules`, 'rules 必须是对象', '写成 { 规则名: 规则 }'));
        for (const [ruleName, rule] of Object.entries(def.events?.rules || {})) {
          if (!isPlainObject(rule)) { problems.push(problem(`${path}.events.rules.${ruleName}`, '规则必须是对象', '写成 { conditionGraph, eventTag, params }')); continue; }
          for (const key of Object.keys(rule)) {
            if (!RULE_KEYS.includes(key)) problems.push(problem(`${path}.events.rules.${ruleName}.${key}`, `未知字段 ${key}`, '规则只接受 conditionGraph、eventTag、params'));
          }
          if (typeof rule.conditionGraph !== 'string' || !rule.conditionGraph) problems.push(problem(`${path}.events.rules.${ruleName}.conditionGraph`, '规则缺少 conditionGraph', '选一张 Validation 图'));
          if (typeof rule.eventTag !== 'string' || !rule.eventTag) problems.push(problem(`${path}.events.rules.${ruleName}.eventTag`, '规则缺少 eventTag', '填一个事件标签'));
          else eventTagNames.add(rule.eventTag);
          if (rule.params !== undefined) {
            if (!isPlainObject(rule.params)) problems.push(problem(`${path}.events.rules.${ruleName}.params`, 'params 必须是对象', '写成 { 参数名: 数值 }'));
            else for (const [key, value] of Object.entries(rule.params)) {
              if (!isNumber(value)) problems.push(problem(`${path}.events.rules.${ruleName}.params.${key}`, '规则参数必须是有限数值', '填一个数'));
            }
          }
        }
        if (def.events.onChange !== undefined) {
          if (typeof def.events.onChange !== 'string' || !def.events.onChange) problems.push(problem(`${path}.events.onChange`, 'onChange 必须是事件标签名', '填一个事件标签，或写 null 取消'));
          else eventTagNames.add(def.events.onChange);
        }
      }
    }
  });
  if (problems.length) throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', `属性定义表不合法，共 ${problems.length} 处问题。`, problems);

  // 二、引用的图必须存在。
  const requireGraph = (graphId, path, purpose) => {
    const graph = graphs[graphId];
    if (!graph) { problems.push(problem(path, `找不到图「${graphId}」`, '确认图已定义，id 要完全一致')); return null; }
    collectTagNames(graph, tagNames);
    return graph;
  };
  names.forEach((name) => {
    const def = definitions[name];
    const path = `attributes.${name}`;
    if (def.mode === 'Computed') {
      requireGraph(def.calcGraph, `${path}.calcGraph`, 'calc');
      for (const [variant, graphId] of Object.entries(def.variants || {})) {
        if (typeof graphId !== 'string') problems.push(problem(`${path}.variants.${variant}`, '变体必须指向一张图', '填图 id'));
        else requireGraph(graphId, `${path}.variants.${variant}`, 'calc');
      }
    }
    if (def.constraints?.clampGraph !== undefined) {
      if (typeof def.constraints.clampGraph !== 'string') problems.push(problem(`${path}.constraints.clampGraph`, 'clampGraph 必须是图 id', '填图 id'));
      else requireGraph(def.constraints.clampGraph, `${path}.constraints.clampGraph`, 'clamp');
    }
    for (const [ruleName, rule] of Object.entries(def.events?.rules || {})) {
      requireGraph(rule.conditionGraph, `${path}.events.rules.${ruleName}.conditionGraph`, 'rule');
    }
  });
  // 效果模板里的幅度图也要在这里登记，它们读的标签必须进标签表，运行期才知道标签变化该标脏谁。
  (options.magnitudeGraphIds || []).forEach((graphId, index) => {
    requireGraph(graphId, `magnitudeGraphs[${index}]`, 'magnitude');
  });
  // 效果模板授予的标签、到期条件查的标签不出现在任何图里，也要进标签表，运行期才有编号可写。
  (options.tags || []).forEach((tag, index) => {
    if (typeof tag !== 'string' || !tag) problems.push(issue('error', `tags[${index}]`, '标签路径必须是非空字符串', '写成 Level.LevelUp 这样的路径'));
    else tagNames.add(tag);
  });
  if (problems.length) throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', `属性定义表不合法，共 ${problems.length} 处问题。`, problems);

  // 三、编号与编译。
  const tagPaths = [...tagNames].sort();
  const tagIds = new Map(tagPaths.map((tag, index) => [tag, index]));
  const eventTags = [...eventTagNames].sort();
  const count = names.length;
  const modes = new Uint8Array(count);
  const channelCount = new Uint8Array(count);
  const channelNames = new Array(count);
  const calc = new Array(count).fill(null);
  const variants = new Array(count).fill(null);
  const constraints = new Array(count).fill(null);
  const events = new Array(count).fill(null);
  const programs = [];

  names.forEach((name, attrId) => {
    const def = definitions[name];
    const path = `attributes.${name}`;
    const attributeChannelIds = def.mode === 'Computed' ? Object.keys(def.channels || {}) : [];
    channelNames[attrId] = attributeChannelIds;
    channelCount[attrId] = attributeChannelIds.length;

    const resolveFor = (configIds) => ({
      channel: (channel) => attributeChannelIds.indexOf(channel),
      attribute: (attribute) => (ids.has(attribute) ? ids.get(attribute) : -1),
      tag: (tag) => (tagIds.has(tag) ? tagIds.get(tag) : -1),
      configKey: (key) => configIds.indexOf(key),
    });
    const compile = (graphId, purpose, at, configIds = []) => {
      const program = compileValueGraph(graphs[graphId], { purpose, arithmetic: arith, resolve: resolveFor(configIds) });
      programs.push(program);
      return program;
    };
    const collectIssues = (at, doCompile) => {
      try { return doCompile(); } catch (error) {
        if (!(error instanceof ContractError)) throw error;
        for (const item of error.issues) problems.push({ ...item, field_path: `${at} → ${item.field_path}` });
        return null;
      }
    };

    if (def.mode === 'Computed') {
      modes[attrId] = MODE_COMPUTED;
      calc[attrId] = { graphId: def.calcGraph, program: collectIssues(`${path}.calcGraph`, () => compile(def.calcGraph, 'calc', `${path}.calcGraph`)) };
      if (def.variants && Object.keys(def.variants).length) {
        variants[attrId] = new Map();
        for (const [variant, graphId] of Object.entries(def.variants)) {
          if (typeof graphId !== 'string') continue;
          variants[attrId].set(variant, { graphId, program: collectIssues(`${path}.variants.${variant}`, () => compile(graphId, 'calc', `${path}.variants.${variant}`)) });
        }
      }
    } else {
      modes[attrId] = MODE_DIRECT;
    }

    // 上下限：attr 为 -1 表示用 value 里的常量，否则读那个属性的 Current。
    const bound = { hasMin: false, minAttr: -1, minValue: 0, hasMax: false, maxAttr: -1, maxValue: 0, clamp: null, clampGraphId: null };
    for (const which of ['min', 'max']) {
      const spec = def.constraints?.[which];
      if (spec === undefined || spec === null) continue;
      const at = `${path}.constraints.${which}`;
      if (!isPlainObject(spec) || ('const' in spec) === ('attribute' in spec)) {
        problems.push(problem(at, '上下限必须恰好是 const 或 attribute 之一', '写 { "const": 0 } 或 { "attribute": "MaxHealth" }'));
        continue;
      }
      if ('const' in spec) {
        if (!isNumber(spec.const)) { problems.push(problem(`${at}.const`, '常量上下限必须是有限数值', '填一个数')); continue; }
        bound[`has${which === 'min' ? 'Min' : 'Max'}`] = true;
        bound[`${which}Attr`] = -1;
        bound[`${which}Value`] = arith.const(spec.const);
      } else {
        if (typeof spec.attribute !== 'string' || !ids.has(spec.attribute)) { problems.push(problem(`${at}.attribute`, `上限绑定的属性不存在：${spec.attribute}`, '只能绑到已声明的属性')); continue; }
        if (spec.attribute === name) { problems.push(problem(`${at}.attribute`, '上下限不能绑到属性自己', '换一个属性')); continue; }
        bound[`has${which === 'min' ? 'Min' : 'Max'}`] = true;
        bound[`${which}Attr`] = ids.get(spec.attribute);
        bound[`${which}Value`] = 0;
      }
    }
    if (typeof def.constraints?.clampGraph === 'string') {
      bound.clampGraphId = def.constraints.clampGraph;
      bound.clamp = collectIssues(`${path}.constraints.clampGraph`, () => compile(def.constraints.clampGraph, 'clamp', `${path}.constraints.clampGraph`));
    }
    constraints[attrId] = bound;

    const eventSpec = { onChange: null, rules: [] };
    if (typeof def.events?.onChange === 'string') eventSpec.onChange = def.events.onChange;
    for (const [ruleName, rule] of Object.entries(def.events?.rules || {})) {
      const at = `${path}.events.rules.${ruleName}`;
      const paramKeys = Object.keys(rule.params || {}).sort();
      const program = collectIssues(at, () => compile(rule.conditionGraph, 'rule', at, paramKeys));
      const params = new Float32Array(paramKeys.length);
      paramKeys.forEach((key, index) => { params[index] = arith.const(rule.params[key]); });
      eventSpec.rules.push({ name: ruleName, eventTag: rule.eventTag, params, program });
    }
    events[attrId] = eventSpec;
  });
  if (problems.length) throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', `属性定义表不合法，共 ${problems.length} 处问题。`, problems);

  // 四、编译幅度图。它读的配置参数按下标访问：每张图自己用到的参数名排序后编成表，调用方按这个顺序传值。
  const magnitudePrograms = new Map();
  (options.magnitudeGraphIds || []).forEach((graphId) => {
    const graph = graphs[graphId];
    if (!graph) return;
    const keys = [...new Set(graph.nodes.filter((node) => resolveOp(node) === 'LoadConfigFloat').map((node) => node.configKey))].sort();
    try {
      const program = compileValueGraph(graph, {
        purpose: 'magnitude',
        arithmetic: arith,
        resolve: {
          channel: () => -1,
          attribute: (attribute) => (ids.has(attribute) ? ids.get(attribute) : -1),
          tag: (tag) => (tagIds.has(tag) ? tagIds.get(tag) : -1),
          configKey: (key) => keys.indexOf(key),
        },
      });
      program.configKeys = keys;
      // 读了叠层数的图只能用在有叠层的场合：Instant 效果的 writes 和 Live 自读都靠这个标记在装载期拦下。
      program.readsStack = graph.nodes.some((node) => resolveOp(node) === 'LoadEffectStack');
      program.liveFn = buildLiveRunner(program, options.specialize !== false && codegenAvailable());
      magnitudePrograms.set(graphId, program);
      programs.push(program);
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      for (const item of error.issues) problems.push({ ...item, field_path: `magnitudeGraphs.${graphId} → ${item.field_path}` });
    }
  });
  if (problems.length) throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', `属性定义表不合法，共 ${problems.length} 处问题。`, problems);

  // 五、依赖图。公式、变体、约束边界、钳制图里读到的属性和标签都算依赖。
  // Live 幅度图读其他属性的依赖是按贡献动态传播的，不进这张静态图。
  const attrDeps = names.map(() => new Set());
  const tagDeps = names.map(() => new Set());
  const addDeps = (attrId, program) => {
    if (!program) return;
    for (const dep of program.deps.attributes) attrDeps[attrId].add(dep);
    for (const dep of program.deps.tags) tagDeps[attrId].add(dep);
  };
  names.forEach((name, attrId) => {
    addDeps(attrId, calc[attrId]?.program);
    for (const variant of variants[attrId]?.values() || []) addDeps(attrId, variant.program);
    addDeps(attrId, constraints[attrId].clamp);
    for (const which of ['minAttr', 'maxAttr']) if (constraints[attrId][which] >= 0) attrDeps[attrId].add(constraints[attrId][which]);
    if (attrDeps[attrId].has(attrId)) problems.push(problem(`attributes.${name}`, `属性 ${name} 依赖它自己`, '公式和约束不能读自己；需要当前值就用 LoadAttrBase 或 LoadProposedValue'));
  });
  if (problems.length) throw new ContractError('GAS.ATTRIBUTES.ERR.InvalidDefinitions', `属性定义表不合法，共 ${problems.length} 处问题。`, problems);

  // 变体从 Map 整理成并列的数组，运行期按整数下标取，不碰字符串。
  const variantLists = variants.map((map) => (map ? { names: [...map.keys()], programs: [...map.values()].map((v) => v.program) } : null));

  const remaining = attrDeps.map((set) => set.size);
  const consumers = names.map(() => []);
  attrDeps.forEach((set, attrId) => { for (const dep of set) consumers[dep].push(attrId); });
  const ready = remaining.map((n, attrId) => (n === 0 ? attrId : -1)).filter((attrId) => attrId >= 0);
  const topo = [];
  while (ready.length) {
    ready.sort((a, b) => a - b);
    const attrId = ready.shift();
    topo.push(attrId);
    for (const consumer of consumers[attrId]) {
      remaining[consumer] -= 1;
      if (remaining[consumer] === 0) ready.push(consumer);
    }
  }
  if (topo.length !== count) {
    const cycle = findCycle(names, attrDeps.map((set) => [...set].sort((a, b) => a - b)));
    const shown = (cycle || names.filter((_, attrId) => remaining[attrId] > 0)).map((attrId) => names[attrId]).join(' → ');
    problems.push(problem('attributes', `属性依赖成环：${shown}`, '让依赖只朝一个方向走；需要打破循环就把读取改成 Snapshot 幅度'));
    throw new ContractError('GAS.ATTRIBUTES.ERR.DependencyCycle', `属性依赖成环：${shown}。`, problems);
  }

  const tagConsumers = tagPaths.map(() => []);
  tagDeps.forEach((set, attrId) => { for (const tag of set) tagConsumers[tag].push(attrId); });

  const schema = {
    count,
    names,
    ids,
    modes,
    channelNames,
    channelCount,
    maxChannels: channelCount.reduce((m, n) => Math.max(m, n), 0),
    calc,
    variants,
    variantLists,
    constraints,
    events,
    tags: { paths: tagPaths, ids: tagIds, consumers: tagConsumers.map((list) => Int32Array.from(list)) },
    eventTags,
    magnitudePrograms,
    attrDeps: attrDeps.map((set) => Int32Array.from([...set].sort((a, b) => a - b))),
    tagDeps: tagDeps.map((set) => Int32Array.from([...set].sort((a, b) => a - b))),
    attrConsumers: consumers.map((list) => Int32Array.from(list.sort((a, b) => a - b))),
    topoOrder: Int32Array.from(topo),
    programs,
    arithmetic: arith,
  };
  // 每个属性一个批量系统；只有 Computed 属性和带约束的 Direct 属性才需要进重算，其余永远不会被标脏。
  schema.systems = buildSystems(schema, { specialize: options.specialize });
  schema.active = new Uint8Array(count);
  names.forEach((name, attrId) => {
    const bound = constraints[attrId];
    schema.active[attrId] = modes[attrId] === MODE_COMPUTED || bound.hasMin || bound.hasMax || bound.clamp ? 1 : 0;
  });
  return schema;
}

/** schema 的可读摘要，给页面和导出报告用。 */
export function describeSchema(schema) {
  return {
    attributes: schema.names.map((name, attrId) => ({
      name,
      mode: schema.modes[attrId] === MODE_COMPUTED ? 'Computed' : 'Direct',
      channels: schema.channelNames[attrId],
      calcGraph: schema.calc[attrId]?.graphId ?? null,
      variants: schema.variants[attrId] ? [...schema.variants[attrId].keys()] : [],
      reads: Array.from(schema.attrDeps[attrId], (id) => schema.names[id]),
      tags: Array.from(schema.tagDeps[attrId], (id) => schema.tags.paths[id]),
      rules: schema.events[attrId].rules.map((rule) => rule.name),
    })),
    topoOrder: [...schema.topoOrder].map((id) => schema.names[id]),
    tags: schema.tags.paths,
    eventTags: schema.eventTags,
  };
}
