/**
 * 合同图的作者侧逻辑（纯函数，不依赖 React）。
 *
 * 合同图是 DataGraph 里 usage 为 attribute_calculation / validation / curve 的那三种：
 *   attribute_calculation  属性公式图或钳制图（Formula）
 *   validation             事件规则图（Validation）
 *   curve                  幅度图（Formula，只读叠层、配置和自身上下文）
 * 作者在数据流画布上作图，节点类型就是公式编译器的 op 名；这里负责三件事：
 *   1. 从编译器词表派生节点目录，保证编辑器能拖出来的节点和编译器认的 op 永远一致。
 *   2. 按用途过滤节点库：这个用途的图里不允许出现的 op 不进面板。
 *   3. 实时校验：画布 → 引擎格式 → 按用途编译，把问题指到具体节点。
 */
import { VALUE_GRAPH_OPS, compileValueGraph } from '../gas/formulaCompiler.js';
import { ContractError } from '../gas/errors.js';
import { issue } from '../gas/errors.js';
import { toEngineGraph, CANVAS_OUTPUT_TYPES } from './graphAdapter.js';
import { CORE_GRAPHS } from './coreGraphs.js';

const problem = (severity, field_path, message, fix) => issue(severity, field_path, message, fix);

/** DataGraph.usage → 这张图能充当的合同用途。general 不在其中：它是旧的通用数据图，不进合同。 */
export const GAS_GRAPH_USAGES = Object.freeze({
  attribute_calculation: Object.freeze(['calc', 'clamp']),
  validation: Object.freeze(['rule']),
  curve: Object.freeze(['magnitude']),
});

export const PURPOSE_LABELS = Object.freeze({ calc: '属性公式', clamp: '钳制', rule: '事件规则', magnitude: '幅度' });
export const USAGE_LABELS = Object.freeze({ attribute_calculation: '属性计算 / 钳制', validation: '校验', curve: '曲线 / 幅度' });

/** 图记录是否是合同图；是则返回它的 usage，否则返回 null。 */
export function contractUsageOf(record) {
  if (!record || typeof record.usage !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(GAS_GRAPH_USAGES, record.usage) ? record.usage : null;
}

export const purposesOfUsage = (usage) => GAS_GRAPH_USAGES[usage] || [];

// ── 节点目录 ──────────────────────────────────────────────────────────────

const GROUPS = Object.freeze({
  LoadAttrBase: '输入', LoadChannelSum: '输入', LoadChannelProduct: '输入', LoadChannelInvProduct: '输入', LoadChannelMin: '输入',
  LoadChannelMax: '输入', LoadChannelCount: '输入', LoadSelfAttribute: '输入', LoadSelfAttributeBase: '输入', GetSelfTagCount: '输入',
  LoadProposedValue: '输入', LoadPreviousValue: '输入', LoadTriggerOldValue: '输入', LoadTriggerNewValue: '输入',
  LoadEffectStack: '输入', LoadConfigFloat: '输入',
  ConstFloat: '常量', ConstBool: '常量',
  AddFloat: '算术', SubFloat: '算术', MulFloat: '算术', DivFloat: '算术', MinFloat: '算术', MaxFloat: '算术', ClampFloat: '算术', AbsFloat: '算术', NegFloat: '算术',
  CompareGtFloat: '比较', CompareGteFloat: '比较', CompareLtFloat: '比较', CompareLteFloat: '比较', CompareEqFloat: '比较', CompareNeFloat: '比较',
  AndBool: '逻辑', OrBool: '逻辑', NotBool: '逻辑',
  SelectFloat: '选择', SkipWhen: '选择',
});

const TEXT = Object.freeze({
  LoadAttrBase: ['属性底数', '正在计算的属性的 Base'],
  LoadChannelSum: ['通道求和', '通道里所有贡献之和，空通道为 0'],
  LoadChannelProduct: ['通道乘积', '通道里所有贡献之积，空通道为 1'],
  LoadChannelInvProduct: ['通道递减乘积', 'Π(1 − 贡献)，用于减伤、减速这类递减叠加'],
  LoadChannelMin: ['通道最小值', '通道里最小的贡献；空通道读出 0（不是 −∞），贡献可能为负时先用 LoadChannelCount 判断空通道'],
  LoadChannelMax: ['通道最大值', '通道里最大的贡献；空通道读出 0（不是 +∞），贡献可能为正时先用 LoadChannelCount 判断空通道'],
  LoadChannelCount: ['通道条数', '通道里生效的贡献条数'],
  LoadSelfAttribute: ['自身属性当前值', '被作用实体（目标）上另一个属性的 Current，读的是上一次结算后的值'],
  LoadSelfAttributeBase: ['自身属性底数', '被作用实体（目标）上另一个属性的 Base，不受临时加成影响'],
  GetSelfTagCount: ['自身标签层数', '被作用实体（目标）上某个 GameplayTag 自身的层数：只看这个标签，不含下级，禁用态不影响计数'],
  LoadProposedValue: ['候选值', '钳制图专用：过了上下限之后、还没过钳制图的值'],
  LoadPreviousValue: ['变化前的值', '钳制图专用：本次变化之前的 Current'],
  LoadTriggerOldValue: ['触发前的值', '规则图专用：触发这次事件的旧值'],
  LoadTriggerNewValue: ['触发后的值', '规则图专用：触发这次事件的新值'],
  LoadEffectStack: ['效果叠层数', '幅度图专用：这条贡献所属效果的当前叠层数；Instant 效果的 writes 不能用（它没有叠层）'],
  LoadConfigFloat: ['配置参数', '按参数名读配置参数（只认 Float / Int）：幅度图里读所属效果的 configParams，属性事件规则图里读这条规则的 params'],
  ConstFloat: ['数值常量', '一个固定的数'],
  ConstBool: ['布尔常量', 'true 或 false'],
  AddFloat: ['加', 'a + b'], SubFloat: ['减', 'a − b'], MulFloat: ['乘', 'a × b'], DivFloat: ['除', 'a ÷ b，除数为 0 时失败关闭'],
  MinFloat: ['取小', 'a、b 里较小的'], MaxFloat: ['取大', 'a、b 里较大的'],
  ClampFloat: ['钳制', '把值限制在 [min, max]'], AbsFloat: ['绝对值', '|value|'], NegFloat: ['取负', '−value'],
  CompareGtFloat: ['大于', 'a > b'], CompareGteFloat: ['大于等于', 'a ≥ b'], CompareLtFloat: ['小于', 'a < b'],
  CompareLteFloat: ['小于等于', 'a ≤ b'], CompareEqFloat: ['等于', 'a = b'], CompareNeFloat: ['不等于', 'a ≠ b'],
  AndBool: ['并且', 'a 与 b 同时成立'], OrBool: ['或者', 'a 或 b 成立'], NotBool: ['取非', 'condition 的反面'],
  SelectFloat: ['二选一', '条件成立取 a，否则取 b'],
  SkipWhen: ['条件跳过', '幅度图专用：条件成立时这条贡献本次不生效，不占通道的任何统计'],
});

const PORT_LABELS = Object.freeze({ a: 'A', b: 'B', value: '值', min: '最小', max: '最大', condition: '条件' });
const TYPE_NAMES = Object.freeze({ float: 'number', bool: 'boolean' });
const PARAMS = Object.freeze({
  LoadChannelSum: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadChannelProduct: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadChannelInvProduct: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadChannelMin: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadChannelMax: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadChannelCount: [{ key: 'channel', source: 'gasChannels', placeholder: '通道' }],
  LoadSelfAttribute: [{ key: 'attribute', source: 'gasAttributes', placeholder: '属性' }],
  LoadSelfAttributeBase: [{ key: 'attribute', source: 'gasAttributes', placeholder: '属性' }],
  GetSelfTagCount: [{ key: 'tag', source: 'gasTags', placeholder: '标签' }],
  LoadConfigFloat: [{ key: 'configKey', type: 'text', placeholder: '参数名' }],
  ConstFloat: [{ key: 'floatValue', type: 'number', defaultValue: 0 }],
  ConstBool: [{ key: 'boolValue', type: 'boolean', defaultValue: false }],
});

const usagesFor = (purposes) => Object.keys(GAS_GRAPH_USAGES).filter((usage) => GAS_GRAPH_USAGES[usage].some((purpose) => purposes.includes(purpose)));

/** 从编译器词表派生合同节点目录：{ op: { label, description, group, inputs, outputs, params, usages } }。 */
export function buildContractNodeSpecs() {
  const specs = {};
  for (const [op, spec] of Object.entries(VALUE_GRAPH_OPS)) {
    const [label, description] = TEXT[op] || [op, ''];
    specs[op] = {
      op,
      label,
      description,
      group: GROUPS[op] || '算术',
      inputs: Object.entries(spec.inputs).map(([id, type]) => ({ id, label: PORT_LABELS[id] || id, type: TYPE_NAMES[type] })),
      outputs: [{ id: 'value', label: '值', type: TYPE_NAMES[spec.out] }],
      params: (PARAMS[op] || []).map((param) => ({ type: 'select', ...param })),
      usages: usagesFor(spec.purposes),
    };
  }
  return specs;
}

export const CONTRACT_NODE_SPECS = Object.freeze(buildContractNodeSpecs());

/** 某个用途的图里允许出现的 op。 */
export function allowedOpsForUsage(usage) {
  return Object.values(CONTRACT_NODE_SPECS).filter((spec) => spec.usages.includes(usage)).map((spec) => spec.op);
}

/** 画布上的输出节点：按返回类型选。 */
export const CONTRACT_OUTPUT_TYPES = Object.freeze({ number: 'output_number', boolean: 'output_boolean' });
const OUTPUT_RETURN_TYPES = Object.freeze({ output_number: 'number', output_boolean: 'boolean', output: 'number', output_bool: 'boolean' });

/** 每种合同用途固定一种出口：规则图回答「成不成立」，返回布尔；其余返回数值。 */
export const returnTypeForUsage = (usage) => (usage === 'validation' ? 'boolean' : 'number');

/** 新建合同图时的初始画布：只有一个空的输出节点，作者一眼看得到出口在哪。 */
export function defaultContractCanvas(id, usage, position = { x: 560, y: 180 }) {
  const returnType = returnTypeForUsage(usage);
  const type = CONTRACT_OUTPUT_TYPES[returnType];
  return {
    nodes: [{ id: `output-${type}`, type, position, data: {}, inputs: [{ id: 'value', label: '返回值', type: returnType }], outputs: [], locked: true }],
    connections: [],
    blackboard: {},
  };
}

// ── 实时校验 ──────────────────────────────────────────────────────────────

const indexByName = (names) => {
  const sorted = [...new Set(names)].sort();
  const map = new Map(sorted.map((name, index) => [name, index]));
  return { map, count: sorted.length };
};

/**
 * 把问题对回节点。适配器的问题带画布下标；编译器的问题带引擎节点 id——对画布图来说它要么就是画布节点 id，
 * 要么是适配器给没连线的端口补出来的常量「画布节点 id__端口」；对引擎格式的图就是节点 id 本身。对不上（图级问题）时为 null。
 */
function canvasNodeIdOf(view, fieldPath) {
  const [first] = String(fieldPath).split('.');
  if (!first) return null;
  if (!view) return first;
  const indexed = /nodes\[(\d+)\]/.exec(String(fieldPath));
  if (indexed) return view.nodes[Number(indexed[1])]?.id ?? null;
  if (view.nodes.some((node) => node.id === first)) return first;
  const cut = first.lastIndexOf('__');
  return cut > 0 && view.nodes.some((node) => node.id === first.slice(0, cut)) ? first.slice(0, cut) : null;
}

const annotate = (view, issues) => issues.map((item) => ({ ...item, node_id: canvasNodeIdOf(view, item.field_path) }));

const typeName = (type) => (type === 'boolean' ? '布尔' : '数值');

/**
 * 校验一张合同图。三种输入都认：
 *   - 数据图记录 { graph_id, usage, return_type, graph_definition }（graph_definition 是 JSON 字符串或对象）
 *   - 画布对象 { id, usage, return_type, nodes, connections }
 *   - 引擎格式的图（Core 标准图），节点带 op；这时要显式给 usage
 * context 是 { attributes: [{ attribute_id, channels: string[] }], tags: string[] }。
 * 同一个 usage 可能对应几个用途（属性计算图既能当公式也能当钳制），任一用途编译通过即合法，并回报是哪个用途。
 * 每条问题都带 node_id（能对到画布节点时），界面用它定位。
 */
export function validateContractGraph(record, context = {}) {
  const usage = contractUsageOf(record);
  if (!usage) return { ok: false, usage: null, purpose: null, issues: [problem('error', 'usage', `用途「${record?.usage}」不是合同图用途`, '把图的用途设为 attribute_calculation、validation 或 curve')] };
  const id = record.graph_id ?? record.id;
  const view = canvasViewOf(record);

  // 出口是显式的：画布上的合同图必须自己画输出节点，而且类型跟用途一致。引擎格式的图由编译器全程把关。
  const expected = returnTypeForUsage(usage);
  if (record.return_type !== undefined && record.return_type !== expected) {
    return { ok: false, usage, purpose: null, issues: [problem('error', 'return_type', `用途「${USAGE_LABELS[usage]}」的图必须返回${typeName(expected)}，这张图声明的是 ${record.return_type}`, `把出口类型改成 ${expected}`)] };
  }
  if (view) {
    const { nodes } = view;
    const outputs = nodes.filter((node) => Object.prototype.hasOwnProperty.call(CANVAS_OUTPUT_TYPES, node.type));
    if (outputs.length === 0) {
      return { ok: false, usage, purpose: null, issues: [problem('error', 'nodes', '画布上没有输出节点', '放一个输出节点，把要返回的值接到它的「返回值」端口')] };
    }
    if (outputs.length > 1) {
      const extras = outputs.slice(1).map((node) => problem('error', `nodes[${nodes.indexOf(node)}].type`, `输出节点「${node.id}」是多出来的`, '一张图只能有一个输出节点，删掉多余的'));
      return { ok: false, usage, purpose: null, issues: annotate(view, extras) };
    }
    if (OUTPUT_RETURN_TYPES[outputs[0].type] !== expected) {
      const [wrong] = annotate(view, [problem('error', `nodes[${nodes.indexOf(outputs[0])}].type`, `这张图要返回${typeName(expected)}，输出节点却是${typeName(OUTPUT_RETURN_TYPES[outputs[0].type])}型`, `换一个「输出（${typeName(expected)}）」节点`)]);
      return { ok: false, usage, purpose: null, issues: [wrong] };
    }
  }

  const { graph, issues } = toEngineGraph(record);
  if (!graph) return { ok: false, usage, purpose: null, issues: annotate(view, issues) };

  // 通道按属性声明：记录里是对象 { flat: {} }，测试和调用方也可能给数组，两种都认。
  const channelNames = (attribute) => (Array.isArray(attribute.channels) ? attribute.channels : Object.keys(attribute.channels || {}));
  const attributes = indexByName((context.attributes || []).map((a) => a.attribute_id));
  const tags = indexByName(context.tags || []);
  const channels = indexByName((context.attributes || []).flatMap(channelNames));
  const configKeys = indexByName(graph.nodes.filter((node) => node.op === 'LoadConfigFloat').map((node) => node.configKey));
  const lookup = ({ map }) => (name) => (map.has(name) ? map.get(name) : -1);
  const resolve = { attribute: lookup(attributes), tag: lookup(tags), channel: lookup(channels), configKey: lookup(configKeys) };

  const failures = [];
  let program = null;
  let purpose = null;
  for (const candidate of GAS_GRAPH_USAGES[usage]) {
    try {
      program = compileValueGraph(graph, { purpose: candidate, resolve });
      purpose = candidate;
      break;
    } catch (error) {
      if (!(error instanceof ContractError)) throw error;
      failures.push({ purpose: candidate, issues: annotate(view, error.issues) });
    }
  }

  // 没连到输出的节点由适配器剔除并报 info（「没有连到输出节点，不参与计算」），这里不重复报。
  if (program) return { ok: true, usage, purpose, issues: annotate(view, issues), program, nodeCount: graph.nodes.length, attempts: failures };
  // 几个用途都没过：优先展示贴合这张图实际用到的输入节点的那组问题。
  const usesCalcOnly = graph.nodes.some((node) => ['LoadAttrBase', 'LoadChannelSum', 'LoadChannelProduct', 'LoadChannelInvProduct', 'LoadChannelMin', 'LoadChannelMax', 'LoadChannelCount'].includes(node.op));
  const preferred = failures.find((f) => (usesCalcOnly ? f.purpose === 'calc' : f.purpose !== 'calc')) || failures[0];
  return { ok: false, usage, purpose: null, issues: [...annotate(view, issues), ...preferred.issues], attempts: failures, id };
}

/**
 * 画布格式的图拆出 { nodes, connections }；引擎格式（节点带 op，边叫 controlEdges / valueEdges）返回 null。
 * 空画布（有 connections 数组、没有节点）也算画布：要按「没有输出节点」来报，而不是「图没有节点」。
 */
function canvasViewOf(record) {
  let def = record.graph_definition ?? record;
  if (typeof def === 'string') { try { def = JSON.parse(def); } catch { return null; } }
  if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.connections)) return null;
  return def.nodes.length === 0 || def.nodes.some((node) => node.type && !node.op) ? { nodes: def.nodes, connections: def.connections } : null;
}

// ── 选图候选 ──────────────────────────────────────────────────────────────

const CORE_USAGE_BY_KIND = Object.freeze({ Formula: 'attribute_calculation', Validation: 'validation' });

/**
 * 给选图下拉用：把 Core 标准图和合同数据图按「此刻能当什么用」分类。
 * 返回 { calc: [], clamp: [], rule: [], magnitude: [] }，每项 { id, label, core, ok, issues }。
 * 编不过的图也列出来（ok 为 false）：被引用的图坏了要让人看见，不能从下拉里悄悄消失。
 */
export function listGraphCandidates(dataGraphs, context = {}) {
  const result = { calc: [], clamp: [], rule: [], magnitude: [] };
  const push = (entry, purposes) => purposes.forEach((purpose) => result[purpose].push(entry));
  for (const graph of Object.values(CORE_GRAPHS)) {
    const usage = CORE_USAGE_BY_KIND[graph.kind];
    const status = validateContractGraph({ ...graph, usage }, context);
    push({ id: graph.id, label: graph.id, core: true, ok: status.ok, issues: status.issues }, status.ok ? [status.purpose] : GAS_GRAPH_USAGES[usage]);
  }
  for (const record of dataGraphs || []) {
    const usage = contractUsageOf(record);
    if (!usage) continue;
    const id = record.graph_id ?? record.id;
    const status = validateContractGraph(record, context);
    push({ id, label: record.name && record.name !== id ? `${record.name} · ${id}` : id, core: false, ok: status.ok, issues: status.issues }, status.ok ? [status.purpose] : GAS_GRAPH_USAGES[usage]);
  }
  return result;
}
