/**
 * 图适配器。把 LudotsJS 里存的图统一转成引擎 GAS/graphs.json 的 ControlFlow 格式：
 *   { id, kind: 'Formula' | 'Validation', entry, nodes: [{ id, op, ...字段 }], controlEdges, valueEdges }
 *
 * 应用里的图有三种存法，这里都能读：
 *   1. 引擎格式：nodes[].op 已经是 C# 的 op 名。
 *   2. 画布格式（React Flow）：nodes[].type 是编辑器的节点类型，connections 是连线，没有控制边。
 *      纯算术节点走别名表；按值依赖排成一条控制链；输出节点转成返回节点。
 *   3. 线性格式：nodes[].next 和 nodes[].inputs，早期导出器用的形式。
 * 画布上的输入节点（blackboard_get）和数组节点（sum / max 等）没有对应的引擎 op，原样报告出来，不猜。
 */
import { LEGACY_OP_ALIASES, VALUE_GRAPH_OPS, CONTROL_GRAPH_OPS, resolveOp } from '../gas/formulaCompiler.js';
import { issue } from '../gas/errors.js';

const ENGINE_NODE_FIELDS = ['id', 'op', 'floatValue', 'boolValue', 'channel', 'attribute', 'tag', 'configKey'];
const CANVAS_ONLY_FIELDS = new Set([
  'type', 'data', 'position', 'positionAbsolute', 'width', 'height', 'selected', 'dragging', 'inputs', 'outputs', 'measured',
  'label', 'parentId', 'extent', 'zIndex', 'resizing', 'style', 'targetPosition', 'sourcePosition', 'focusable',
  'connectable', 'deletable', 'draggable', 'selectable', 'hidden', 'ariaLabel', 'origin', 'handles', 'domAttributes', 'next',
]);
const OUTPUT_TYPES = { output: 'HaltReturnFloat', output_number: 'HaltReturnFloat', output_boolean: 'HaltReturnBool', output_bool: 'HaltReturnBool' };

const problem = (severity, field_path, message, fix) => issue(severity, field_path, message, fix);

export function parseGraphDefinition(definition) {
  return typeof definition === 'string' ? JSON.parse(definition) : definition;
}

const isCanvas = (def) => Array.isArray(def && def.nodes) && Array.isArray(def.connections)
  && def.nodes.some((node) => node.type && !node.op);
const isLinear = (def) => Array.isArray(def && def.nodes) && def.nodes.some((node) => node.op && (node.next !== undefined || node.inputs !== undefined)) && !Array.isArray(def.controlEdges);

/** 按值依赖做稳定拓扑排序，返回节点下标。成环返回 null。 */
function topologicalOrder(nodes, producerOf) {
  const inputsOf = (index) => Object.keys(VALUE_GRAPH_OPS[resolveOp(nodes[index])]?.inputs || CONTROL_GRAPH_OPS[resolveOp(nodes[index])]?.inputs || {});
  const remaining = nodes.map((_, index) => inputsOf(index).filter((port) => producerOf.has(`${index}:${port}`)).length);
  const consumers = nodes.map(() => []);
  nodes.forEach((_, index) => {
    for (const port of inputsOf(index)) {
      const producer = producerOf.get(`${index}:${port}`);
      if (producer !== undefined) consumers[producer].push(index);
    }
  });
  const order = [];
  const ready = remaining.map((n, index) => (n === 0 ? index : -1)).filter((index) => index >= 0);
  while (ready.length) {
    ready.sort((a, b) => a - b);
    const index = ready.shift();
    order.push(index);
    for (const consumer of consumers[index]) {
      remaining[consumer] -= 1;
      if (remaining[consumer] === 0) ready.push(consumer);
    }
  }
  return order.length === nodes.length ? order : null;
}

function fromCanvas(id, def, kind, issues) {
  const nodes = [];
  const opById = new Map();
  def.nodes.forEach((node, index) => {
    const path = `graphs.${id}.nodes[${index}]`;
    const outputOp = OUTPUT_TYPES[node.type];
    const op = outputOp || LEGACY_OP_ALIASES[node.type] || node.type;
    if (!outputOp && !VALUE_GRAPH_OPS[op] && !CONTROL_GRAPH_OPS[op]) {
      const hint = node.type === 'blackboard_get'
        ? 'blackboard_get 不进公式图：把它改写成显式输入 op（LoadChannelSum、LoadSelfAttribute、GetSelfTagCount、ConstFloat）'
        : '这个节点没有对应的引擎 op；数组归约请改用 LoadChannelSum / LoadChannelMax 等通道读取';
      issues.push(problem('error', `${path}.type`, `画布节点「${node.id}」的类型 ${node.type} 无法转成引擎 op`, hint));
      return;
    }
    const data = node.data || {};
    const converted = { id: node.id, op };
    if (op === 'ConstFloat') converted.floatValue = data.value;
    if (op === 'ConstBool') converted.boolValue = data.value;
    if (!outputOp) {
      if (op === 'LoadChannelSum' || op === 'LoadChannelProduct' || op === 'LoadChannelInvProduct' || op === 'LoadChannelMin' || op === 'LoadChannelMax' || op === 'LoadChannelCount') converted.channel = data.channel ?? data.key;
      else if (op === 'LoadSelfAttribute' || op === 'LoadSelfAttributeBase') converted.attribute = data.attribute ?? data.key;
      else if (op === 'GetSelfTagCount') converted.tag = data.tag ?? data.key;
      else if (op === 'LoadConfigFloat') converted.configKey = data.configKey ?? data.key;
    }
    nodes.push(converted);
    opById.set(node.id, op);
  });
  const indexById = new Map(nodes.map((node, index) => [node.id, index]));
  const producerOf = new Map();
  const valueEdges = [];
  (def.connections || []).forEach((connection, index) => {
    const target = indexById.get(connection.toNode);
    if (target === undefined || !indexById.has(connection.fromNode)) return;
    const op = nodes[target].op;
    const port = CONTROL_GRAPH_OPS[op] ? 'value' : connection.toPort;
    const key = `${target}:${port}`;
    if (producerOf.has(key)) {
      issues.push(problem('error', `graphs.${id}.connections[${index}]`, `节点 ${connection.toNode} 的输入 ${port} 被连接了两次`, '一个输入端口只接一条线'));
      return;
    }
    producerOf.set(key, indexById.get(connection.fromNode));
    valueEdges.push({ from: connection.fromNode, to: connection.toNode, toPort: port });
  });
  const order = topologicalOrder(nodes, producerOf);
  if (!order) {
    issues.push(problem('error', `graphs.${id}.connections`, '连线成环', '公式图不能有环'));
    return null;
  }
  const controlEdges = [];
  for (let i = 0; i < order.length - 1; i++) controlEdges.push({ from: nodes[order[i]].id, fromPort: 'next', to: nodes[order[i + 1]].id });
  const last = nodes[order[order.length - 1]];
  if (!CONTROL_GRAPH_OPS[last.op]) {
    // 没画输出节点：按图种补一个返回节点。
    const returnId = '__return';
    nodes.push({ id: returnId, op: kind === 'Validation' ? 'HaltReturnBool' : 'HaltReturnFloat' });
    controlEdges.push({ from: last.id, fromPort: 'next', to: returnId });
    valueEdges.push({ from: last.id, to: returnId, toPort: 'value' });
  }
  return { id, kind, entry: nodes[order[0]].id, nodes, controlEdges, valueEdges };
}

function fromLinear(id, def, kind, issues) {
  const indexById = new Map(def.nodes.map((node, index) => [node.id, index]));
  const nodes = [];
  const controlEdges = [];
  const valueEdges = [];
  def.nodes.forEach((node, index) => {
    const op = LEGACY_OP_ALIASES[node.op] || node.op;
    const converted = { id: node.id, op };
    for (const field of ENGINE_NODE_FIELDS) if (field !== 'id' && field !== 'op' && node[field] !== undefined) converted[field] = node[field];
    nodes.push(converted);
    if (node.next !== undefined) {
      if (!indexById.has(node.next)) issues.push(problem('error', `graphs.${id}.nodes[${index}].next`, `next 指向不存在的节点：${node.next}`, '只连接图内已有的节点'));
      else controlEdges.push({ from: node.id, fromPort: 'next', to: node.next });
    }
    const ports = Object.keys(VALUE_GRAPH_OPS[op]?.inputs || CONTROL_GRAPH_OPS[op]?.inputs || {});
    (node.inputs || []).forEach((producer, i) => {
      if (!indexById.has(producer)) { issues.push(problem('error', `graphs.${id}.nodes[${index}].inputs[${i}]`, `inputs 指向不存在的节点：${producer}`, '只连接图内已有的节点')); return; }
      valueEdges.push({ from: producer, to: node.id, toPort: ports[i] ?? `in${i}` });
    });
  });
  const entry = def.entry ?? def.nodes[0]?.id;
  if (def.outputs && def.outputs.length) {
    def.outputs.forEach((output, i) => {
      const returnId = `__return${i}`;
      nodes.push({ id: returnId, op: kind === 'Validation' ? 'HaltReturnBool' : 'HaltReturnFloat' });
      valueEdges.push({ from: output.source, to: returnId, toPort: 'value' });
    });
  }
  return { id, kind, entry, nodes, controlEdges, valueEdges };
}

function fromEngine(id, def, kind, issues) {
  const nodes = (def.nodes || []).map((node, index) => {
    const op = resolveOp(node);
    const converted = { id: node.id, op };
    for (const field of ENGINE_NODE_FIELDS) {
      if (field === 'id' || field === 'op') continue;
      if (node[field] !== undefined) converted[field] = node[field];
    }
    const dropped = Object.keys(node).filter((key) => !ENGINE_NODE_FIELDS.includes(key) && !CANVAS_ONLY_FIELDS.has(key));
    if (dropped.length) issues.push(problem('info', `graphs.${id}.nodes[${index}]`, `节点 ${node.id} 的字段 ${dropped.join('、')} 不属于引擎格式，导出时丢弃`, '确认这些字段不是公式需要的'));
    return converted;
  });
  return {
    id,
    kind,
    entry: def.entry,
    nodes,
    controlEdges: (def.controlEdges || []).map((e) => ({ from: e.from, fromPort: e.fromPort, to: e.to })),
    valueEdges: (def.valueEdges || []).map((e) => ({ from: e.from, to: e.to, toPort: e.toPort })),
  };
}

/** 推断图种：显式声明优先，其次看用途和返回类型。 */
export function inferGraphKind(record, definition) {
  if (record.kind) return record.kind;
  if (definition && definition.kind) return definition.kind;
  if (record.usage === 'validation' || record.return_type === 'boolean') return 'Validation';
  return 'Formula';
}

/**
 * 把一条图记录转成引擎格式。返回 { graph, issues }；有 error 级问题时 graph 为 null。
 */
export function toEngineGraph(record, options = {}) {
  const id = record.graph_id ?? record.id;
  const issues = [];
  let def;
  try {
    def = parseGraphDefinition(record.graph_definition ?? record.definition ?? record);
  } catch (error) {
    return { graph: null, issues: [problem('error', `graphs.${id}`, `图定义不是合法 JSON：${error.message}`, '在图编辑器里重新打开并保存')] };
  }
  if (!def || !Array.isArray(def.nodes)) {
    return { graph: null, issues: [problem('error', `graphs.${id}`, '图没有节点', '在图编辑器里补上节点')] };
  }
  const kind = options.kind || inferGraphKind(record, def.runtimeGraph || def);
  const source = def.runtimeGraph || def;
  let graph;
  if (isCanvas(source)) graph = fromCanvas(id, source, kind, issues);
  else if (isLinear(source)) graph = fromLinear(id, source, kind, issues);
  else graph = fromEngine(id, source, kind, issues);
  if (issues.some((item) => item.severity === 'error')) return { graph: null, issues };
  return { graph, issues };
}
