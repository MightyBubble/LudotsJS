/**
 * 公式图编译器。把一张用 C# GraphNodeOp 词表写的纯计算图，编译成一串闭包指令。
 *
 * 与 C# 侧同构：C# 是「GraphControlFlowCompiler 把作者图线性化，VM 按派发表逐条执行」；
 * 这里是「compileValueGraph 把作者图线性化，run 按闭包数组逐条执行」。
 * 编译只做一次；执行时不解析 JSON、不查连线、不分配。
 *
 * 图的格式就是引擎 GAS/graphs.json 的 ControlFlow 格式：
 *   { id, kind: 'Formula' | 'Validation', entry, nodes, controlEdges, valueEdges }
 * 没写 controlEdges 的纯数据流图按值依赖排成一条链，末尾隐式返回最后一个值。
 */
import { strictArithmetic } from './float32.js';
import { ContractError, issue } from './errors.js';
import {
  FOLD_SUM, FOLD_PRODUCT, FOLD_INV_PRODUCT, FOLD_MIN, FOLD_MAX, FOLD_COUNT, FOLD_STRIDE,
} from './channelFold.js';

export const MAX_FLOAT_REGISTERS = 32;
export const MAX_BOOL_REGISTERS = 8;

const HALT_FLOAT = -1;
const HALT_BOOL = -2;
const HALT_SKIP = -3;

const T_FLOAT = 'float';
const T_BOOL = 'bool';
export const GRAPH_PURPOSES = ['calc', 'magnitude', 'clamp', 'rule'];
const CONTROL_PORTS = ['next', 'true', 'false'];

/** 幅度图用 HaltSkip 表示「这次不生效」，调用方看到它就把这条贡献排除在通道统计之外。 */
export const FORMULA_SKIP = Symbol('FormulaSkip');

const op = (out, inputs, extra = {}) => ({ out, inputs, purposes: GRAPH_PURPOSES, csharp: 'planned', ...extra });
const channelOp = (statistic) => op(T_FLOAT, {}, { fields: { channel: 'channel' }, purposes: ['calc'], statistic });
const binaryFloat = { a: T_FLOAT, b: T_FLOAT };
const unaryFloat = { value: T_FLOAT };
const compare = { a: T_FLOAT, b: T_FLOAT };

/**
 * 值节点词表。csharp 标记该 op 在引擎里的状态：
 *   confirmed：引擎已有同名 op；planned：最终方案里要新增的 op；sugar：JS 侧便利写法，C# 尚未立项。
 * purposes 限制 op 能出现在哪种用途的图里：calc 属性公式、magnitude 修改器幅度、clamp 钳制、rule 事件规则。
 */
export const VALUE_GRAPH_OPS = Object.freeze({
  ConstFloat: op(T_FLOAT, {}, { fields: { floatValue: 'float' }, csharp: 'confirmed' }),
  ConstBool: op(T_BOOL, {}, { fields: { boolValue: 'bool' }, csharp: 'confirmed' }),
  LoadAttrBase: op(T_FLOAT, {}, { purposes: ['calc'] }),
  LoadChannelSum: channelOp(FOLD_SUM),
  LoadChannelProduct: channelOp(FOLD_PRODUCT),
  LoadChannelInvProduct: channelOp(FOLD_INV_PRODUCT),
  LoadChannelMin: channelOp(FOLD_MIN),
  LoadChannelMax: channelOp(FOLD_MAX),
  LoadChannelCount: channelOp(FOLD_COUNT),
  LoadSelfAttribute: op(T_FLOAT, {}, { fields: { attribute: 'attribute' }, csharp: 'confirmed' }),
  LoadSelfAttributeBase: op(T_FLOAT, {}, { fields: { attribute: 'attribute' } }),
  GetSelfTagCount: op(T_FLOAT, {}, { fields: { tag: 'tag' } }),
  AddFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  SubFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  MulFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  DivFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  MinFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  MaxFloat: op(T_FLOAT, binaryFloat, { csharp: 'confirmed' }),
  ClampFloat: op(T_FLOAT, { value: T_FLOAT, min: T_FLOAT, max: T_FLOAT }, { csharp: 'confirmed' }),
  AbsFloat: op(T_FLOAT, unaryFloat, { csharp: 'confirmed' }),
  NegFloat: op(T_FLOAT, unaryFloat, { csharp: 'confirmed' }),
  CompareGtFloat: op(T_BOOL, compare, { csharp: 'confirmed' }),
  CompareGteFloat: op(T_BOOL, compare),
  CompareLtFloat: op(T_BOOL, compare),
  CompareLteFloat: op(T_BOOL, compare),
  CompareEqFloat: op(T_BOOL, compare),
  CompareNeFloat: op(T_BOOL, compare),
  AndBool: op(T_BOOL, { a: T_BOOL, b: T_BOOL }, { csharp: 'sugar' }),
  OrBool: op(T_BOOL, { a: T_BOOL, b: T_BOOL }, { csharp: 'sugar' }),
  NotBool: op(T_BOOL, { value: T_BOOL }, { csharp: 'sugar' }),
  // 画布是纯数据流，没有控制边。条件分支用 SelectFloat 表达，引擎侧编译成 BranchBool 加两个返回。
  SelectFloat: op(T_FLOAT, { condition: T_BOOL, a: T_FLOAT, b: T_FLOAT }, { csharp: 'planned' }),
  // 只用于幅度图：条件成立表示这次贡献不生效（等价于走到 HaltSkip），不计入通道的任何统计量。
  SkipWhen: op(T_FLOAT, { condition: T_BOOL, value: T_FLOAT }, { purposes: ['magnitude'], csharp: 'planned' }),
  LoadProposedValue: op(T_FLOAT, {}, { purposes: ['clamp'] }),
  LoadPreviousValue: op(T_FLOAT, {}, { purposes: ['clamp'] }),
  LoadTriggerOldValue: op(T_FLOAT, {}, { purposes: ['rule'] }),
  LoadTriggerNewValue: op(T_FLOAT, {}, { purposes: ['rule'] }),
  LoadEffectStack: op(T_FLOAT, {}, { purposes: ['magnitude'], csharp: 'confirmed' }),
  LoadConfigFloat: op(T_FLOAT, {}, { fields: { configKey: 'config' }, purposes: ['magnitude', 'rule'], csharp: 'confirmed' }),
});

/** 控制节点词表。 */
export const CONTROL_GRAPH_OPS = Object.freeze({
  Jump: { control: 'jump', csharp: 'confirmed' },
  BranchBool: { control: 'branch', inputs: { condition: T_BOOL }, csharp: 'confirmed' },
  HaltReturnFloat: { control: 'halt', result: T_FLOAT, inputs: { value: T_FLOAT } },
  HaltReturnBool: { control: 'halt', result: T_BOOL, inputs: { value: T_BOOL } },
  HaltSkip: { control: 'skip' },
});

/**
 * 旧 DataGraph 编辑器的节点类型别名。只收录能一一对应的纯算术节点；
 * blackboard_get 这类输入节点必须改写成显式输入 op，不在别名表里。
 */
export const LEGACY_OP_ALIASES = Object.freeze({
  number: 'ConstFloat',
  add: 'AddFloat',
  subtract: 'SubFloat',
  multiply: 'MulFloat',
  divide: 'DivFloat',
  clamp: 'ClampFloat',
  min: 'MinFloat',
  max: 'MaxFloat',
  abs: 'AbsFloat',
  neg: 'NegFloat',
  compare_greater: 'CompareGtFloat',
  compare_greater_equal: 'CompareGteFloat',
  compare_less: 'CompareLtFloat',
  compare_less_equal: 'CompareLteFloat',
  compare_equal: 'CompareEqFloat',
  compare_not_equal: 'CompareNeFloat',
  logic_and: 'AndBool',
  logic_or: 'OrBool',
  logic_not: 'NotBool',
  output_number: 'HaltReturnFloat',
  output_boolean: 'HaltReturnBool',
});

const problem = (field_path, message, fix) => issue('error', field_path, message, fix);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

export function resolveOp(node) {
  return LEGACY_OP_ALIASES[node.op] || node.op;
}

const specOf = (name) => VALUE_GRAPH_OPS[name] || CONTROL_GRAPH_OPS[name] || null;

/** 纯数据流图：按值依赖做稳定拓扑排序，返回按执行顺序排列的节点下标。 */
function orderDataflow(nodes, producerOf) {
  const remaining = nodes.map((node, index) => {
    const inputs = specOf(resolveOp(node))?.inputs || {};
    let count = 0;
    for (const port in inputs) if (producerOf.has(`${index}:${port}`)) count += 1;
    return count;
  });
  const consumers = nodes.map(() => []);
  nodes.forEach((node, index) => {
    const inputs = specOf(resolveOp(node))?.inputs || {};
    for (const port in inputs) {
      const producer = producerOf.get(`${index}:${port}`);
      if (producer !== undefined) consumers[producer].push(index);
    }
  });
  const ready = remaining.map((count, index) => (count === 0 ? index : -1)).filter((index) => index >= 0);
  const order = [];
  while (ready.length) {
    // 总是取下标最小的就绪节点，同样的图一定得到同样的顺序。
    ready.sort((a, b) => a - b);
    const index = ready.shift();
    order.push(index);
    for (const consumer of consumers[index]) {
      remaining[consumer] -= 1;
      if (remaining[consumer] === 0) ready.push(consumer);
    }
  }
  if (order.length !== nodes.length) {
    const stuck = nodes.filter((_, index) => remaining[index] > 0).map((node) => node.id);
    throw new ContractError('GAS.FORMULA.ERR.ValueCycle', `值边成环，这些节点互相等待：${stuck.join('、')}。`);
  }
  return order;
}

/** Cooper–Harvey–Kennedy 迭代法求直接支配点。位置 0 是入口。图很小，这里不考虑复杂度。 */
function computeDominators(successors) {
  const count = successors.length;
  const predecessors = new Array(count).fill(null).map(() => []);
  successors.forEach((targets, from) => {
    for (const to of targets) {
      if (to >= 0 && to < count && !predecessors[to].includes(from)) predecessors[to].push(from);
    }
  });
  const dom = new Array(count).fill(-1);
  if (count === 0) return dom;
  dom[0] = 0;
  const intersect = (a, b) => {
    let x = a;
    let y = b;
    while (x !== y) {
      while (x > y) x = dom[x];
      while (y > x) y = dom[y];
    }
    return x;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = 1; b < count; b++) {
      let candidate = -1;
      for (const p of predecessors[b]) {
        if (dom[p] === -1) continue;
        candidate = candidate === -1 ? p : intersect(p, candidate);
      }
      if (candidate !== -1 && dom[b] !== candidate) {
        dom[b] = candidate;
        changed = true;
      }
    }
  }
  return dom;
}

/**
 * 编译一张值图。任何问题都收集齐后一次性抛 ContractError，不带着错误继续编译。
 * options：{ purpose, arithmetic, resolve }
 * resolve 负责把名字解析成非负整数编号，解析不到返回 -1：{ channel(name), attribute(name), tag(path), configKey(name) }。
 */
export function compileValueGraph(graph, options = {}) {
  const arith = options.arithmetic || strictArithmetic;
  const purpose = options.purpose || 'calc';
  const graphId = graph && graph.id ? String(graph.id) : '(未命名)';
  const problems = [];
  if (!GRAPH_PURPOSES.includes(purpose)) {
    throw new ContractError('GAS.FORMULA.ERR.UnknownPurpose', `未知的图用途：${purpose}。`);
  }
  const nodes = Array.isArray(graph && graph.nodes) ? graph.nodes : [];
  if (nodes.length === 0) {
    throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」没有节点。`, [problem('nodes', '节点列表为空', '至少放一个值节点和一个返回节点')]);
  }
  const kind = graph.kind || (purpose === 'rule' ? 'Validation' : 'Formula');
  if (kind !== 'Formula' && kind !== 'Validation') {
    throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」的图种「${kind}」不是公式图。`,
      [problem('kind', `图种「${kind}」不是 Formula 或 Validation`, '返回数值的图用 Formula，返回布尔的图用 Validation')]);
  }

  // 一、结构：节点 id 唯一，边的两端和端口都存在。
  const indexById = new Map();
  nodes.forEach((node, index) => {
    if (typeof node?.id !== 'string' || !node.id) problems.push(problem(`nodes[${index}].id`, '节点缺少 id', '给节点起一个图内唯一的 id'));
    else if (indexById.has(node.id)) problems.push(problem(`nodes[${index}].id`, `节点 id 重复：${node.id}`, '每个节点的 id 在图内必须唯一'));
    else indexById.set(node.id, index);
  });
  if (problems.length) throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」不合法。`, problems);

  const controlOut = nodes.map(() => new Map());
  const producerOf = new Map();
  const incoming = nodes.map(() => []);
  (graph.controlEdges || []).forEach((edge, i) => {
    const from = indexById.get(edge.from);
    const to = indexById.get(edge.to);
    if (from === undefined) { problems.push(problem(`controlEdges[${i}].from`, `控制边起点不存在：${edge.from}`, '只连接图内已有的节点')); return; }
    if (to === undefined) { problems.push(problem(`controlEdges[${i}].to`, `控制边终点不存在：${edge.to}`, '只连接图内已有的节点')); return; }
    if (!CONTROL_PORTS.includes(edge.fromPort)) { problems.push(problem(`controlEdges[${i}].fromPort`, `未知的控制端口：${edge.fromPort}`, '控制端口只能是 next、true、false')); return; }
    if (controlOut[from].has(edge.fromPort)) { problems.push(problem(`controlEdges[${i}]`, `节点 ${edge.from} 的 ${edge.fromPort} 端口接了两条控制边`, '一个控制端口只能接一条边')); return; }
    controlOut[from].set(edge.fromPort, to);
  });
  (graph.valueEdges || []).forEach((edge, i) => {
    const from = indexById.get(edge.from);
    const to = indexById.get(edge.to);
    if (from === undefined) { problems.push(problem(`valueEdges[${i}].from`, `值边起点不存在：${edge.from}`, '只连接图内已有的节点')); return; }
    if (to === undefined) { problems.push(problem(`valueEdges[${i}].to`, `值边终点不存在：${edge.to}`, '只连接图内已有的节点')); return; }
    if (typeof edge.toPort !== 'string') { problems.push(problem(`valueEdges[${i}].toPort`, '值边缺少 toPort', '写明接到目标的哪个输入端口')); return; }
    if (producerOf.has(`${to}:${edge.toPort}`)) { problems.push(problem(`valueEdges[${i}]`, `节点 ${edge.to} 的输入 ${edge.toPort} 被连接了两次`, '一个输入端口只能接一条值边')); return; }
    producerOf.set(`${to}:${edge.toPort}`, from);
    incoming[to].push({ port: edge.toPort, from });
  });
  if (problems.length) throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」不合法。`, problems);

  // 二、线性化。有控制边就沿控制边走；没有就按值依赖排成一条链。
  const hasControl = controlOut.some((ports) => ports.size > 0);
  const order = [];
  const pcOf = nodes.map(() => -1);
  if (!hasControl) {
    if (graph.entry !== undefined) problems.push(problem('entry', '纯数据流图不能指定 entry', '删掉 entry，或者补全控制边'));
    for (const index of orderDataflow(nodes, producerOf)) {
      pcOf[index] = order.length;
      order.push(index);
    }
  } else {
    const entryIndex = indexById.get(graph.entry);
    if (entryIndex === undefined) {
      problems.push(problem('entry', graph.entry === undefined ? '有控制边的图必须指定 entry' : `entry 指向不存在的节点：${graph.entry}`, '把 entry 指到第一个要执行的节点'));
    } else {
      const visiting = new Set();
      const path = [];
      const visit = (index) => {
        if (pcOf[index] >= 0) {
          if (visiting.has(index)) {
            const loop = [...path.slice(path.indexOf(index)), index].map((i) => nodes[i].id).join(' → ');
            problems.push(problem('controlEdges', `控制流成环：${loop}`, '公式图不允许循环；需要分支请用 BranchBool'));
          }
          return;
        }
        visiting.add(index);
        path.push(index);
        pcOf[index] = order.length;
        order.push(index);
        for (const port of CONTROL_PORTS) {
          const target = controlOut[index].get(port);
          if (target !== undefined) visit(target);
        }
        path.pop();
        visiting.delete(index);
      };
      visit(entryIndex);
      const unreachable = nodes.filter((_, index) => pcOf[index] < 0).map((node) => node.id);
      if (unreachable.length) problems.push(problem('controlEdges', `从 entry 走不到这些节点：${unreachable.join('、')}`, '接上控制边，或者删掉多余节点'));
    }
  }
  if (problems.length) throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」不合法。`, problems);

  // 三、逐节点校验、分配寄存器、收集依赖。
  const resolve = options.resolve || {};
  const deps = { attributes: [], channels: [], tags: [], configKeys: [] };
  const usedOps = new Set();
  const regOf = nodes.map(() => -1);
  let floatCount = 0;
  let boolCount = 0;
  const resolveName = (node, field, list) => {
    const resolver = resolve[field];
    const id = resolver ? resolver(node[field]) : -1;
    if (!Number.isInteger(id) || id < 0) {
      problems.push(problem(`${node.id}.${field}`, `无法解析 ${field}：「${node[field]}」`, '确认它已在属性定义或标签表里声明'));
      return 0;
    }
    if (!list.includes(id)) list.push(id);
    return id;
  };
  const locateInput = (index, port, type) => {
    let producer = producerOf.get(`${index}:${port}`);
    // 返回节点只有一个输入，端口名写什么都接受。
    if (producer === undefined && port === 'value' && incoming[index].length === 1 && CONTROL_GRAPH_OPS[resolveOp(nodes[index])]) {
      producer = incoming[index][0].from;
    }
    if (producer === undefined) {
      problems.push(problem(`${nodes[index].id}.${port}`, `节点 ${nodes[index].id} 缺少输入 ${port}`, `给 ${port} 接一条值边`));
      return -1;
    }
    if (!dominates(pcOf[producer], pcOf[index])) {
      problems.push(problem(`${nodes[index].id}.${port}`, `节点 ${nodes[index].id} 的输入 ${port} 来自节点 ${nodes[producer].id}，但并不是每条能走到它的路径都经过那个节点`, '把生产者挪到分支之前，或者在每个分支里各放一份'));
      return -1;
    }
    const producedType = VALUE_GRAPH_OPS[resolveOp(nodes[producer])]?.out;
    if (producedType !== type) {
      problems.push(problem(`${nodes[index].id}.${port}`, `端口 ${nodes[index].id}.${port} 需要 ${type}，接进来的是 ${producedType}`, '换一个类型匹配的节点'));
      return -1;
    }
    return producer;
  };

  for (const index of order) {
    const node = nodes[index];
    const name = resolveOp(node);
    const valueSpec = VALUE_GRAPH_OPS[name];
    const controlSpec = CONTROL_GRAPH_OPS[name];
    if (!valueSpec && !controlSpec) {
      const hint = node.op === 'blackboard_get'
        ? 'blackboard_get 不进公式图：改写成显式输入 op（LoadChannelSum、LoadSelfAttribute、GetSelfTagCount、ConstFloat）'
        : '公式图只能用纯计算 op；随机、时钟、查询、跨实体读取和一切写操作都不允许';
      problems.push(problem(`${node.id}.op`, `op「${node.op}」不在公式图词表内`, hint));
      continue;
    }
    usedOps.add(name);
    if (valueSpec) {
      if (!valueSpec.purposes.includes(purpose)) {
        problems.push(problem(`${node.id}.op`, `op「${name}」不能用于 ${purpose} 图`, '换一个此用途允许的 op'));
        continue;
      }
      const fields = valueSpec.fields || {};
      if ('floatValue' in fields && !isNumber(node.floatValue)) problems.push(problem(`${node.id}.floatValue`, 'ConstFloat 缺少有限的数值', '填一个数'));
      if ('boolValue' in fields && typeof node.boolValue !== 'boolean') problems.push(problem(`${node.id}.boolValue`, 'ConstBool 需要 true 或 false', '填一个布尔值'));
      for (const key of Object.keys(node)) {
        if (key !== 'id' && key !== 'op' && !(key in fields)) problems.push(problem(`${node.id}.${key}`, `节点 ${node.id} 有未知字段 ${key}`, '删掉它，节点只接受它的 op 声明的字段'));
      }
      // 除数是常量 0 在编译期就拦下；除数来自运行期取值的，运行到那一步时失败关闭（float32.js）。
      if (name === 'DivFloat') {
        const divisor = producerOf.get(`${index}:b`);
        const divisorNode = divisor === undefined ? undefined : nodes[divisor];
        if (divisorNode && resolveOp(divisorNode) === 'ConstFloat' && divisorNode.floatValue === 0) {
          problems.push(problem(`${node.id}.b`, 'DivFloat 的除数是常量 0', '给除数一个非 0 的值；除数可能为 0 时用 MaxFloat(除数, 最小值) 兜底'));
        }
      }
      if (problems.length) continue;
      regOf[index] = valueSpec.out === T_FLOAT ? floatCount++ : boolCount++;
    }
  }
  if (problems.length) throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」不合法，共 ${problems.length} 处问题。`, problems);
  if (floatCount > MAX_FLOAT_REGISTERS || boolCount > MAX_BOOL_REGISTERS) {
    throw new ContractError('GAS.FORMULA.ERR.RegistersExhausted', `公式图「${graphId}」寄存器不够：浮点 ${floatCount}/${MAX_FLOAT_REGISTERS}，布尔 ${boolCount}/${MAX_BOOL_REGISTERS}。`,
      [problem('nodes', `寄存器不够：浮点 ${floatCount}/${MAX_FLOAT_REGISTERS}，布尔 ${boolCount}/${MAX_BOOL_REGISTERS}`, '拆成多张图')]);
  }

  // 四、生成指令。每条指令是一个闭包：读寄存器，写寄存器，返回下一条指令的位置。
  // 带分支的图里，一个值只有在「所有能走到消费者的路径都经过生产者」时才有效，所以先算支配点。
  const F = arith.strict ? new Float32Array(MAX_FLOAT_REGISTERS) : new Float64Array(MAX_FLOAT_REGISTERS);
  const B = new Uint8Array(MAX_BOOL_REGISTERS);
  const code = new Array(order.length + 1).fill(null);
  let ctx = null;
  let retF = 0;
  let retB = 0;

  const successors = new Array(order.length);
  for (let pc = 0; pc < order.length; pc++) {
    const index = order[pc];
    const name = resolveOp(nodes[index]);
    const outs = controlOut[index];
    const nextIndex = outs.get('next');
    if (VALUE_GRAPH_OPS[name]) successors[pc] = [nextIndex === undefined ? pc + 1 : pcOf[nextIndex]];
    else if (name === 'Jump') successors[pc] = nextIndex === undefined ? [] : [pcOf[nextIndex]];
    else if (name === 'BranchBool') successors[pc] = [outs.get('true'), outs.get('false')].filter((i) => i !== undefined).map((i) => pcOf[i]);
    else successors[pc] = [];
  }
  const immediateDominator = computeDominators(successors);
  const dominates = (a, b) => {
    let runner = b;
    while (runner > a) runner = immediateDominator[runner];
    return runner === a;
  };

  for (let pc = 0; pc < order.length; pc++) {
    const index = order[pc];
    const node = nodes[index];
    const name = resolveOp(node);
    const valueSpec = VALUE_GRAPH_OPS[name];
    const controlSpec = CONTROL_GRAPH_OPS[name];
    const outs = controlOut[index];
    // 值节点沿自己的 next 边走；没有控制边的图直接落到下一条。
    const nextIndex = outs.get('next');
    const NEXT = nextIndex === undefined ? pc + 1 : pcOf[nextIndex];

    if (valueSpec) {
      if (hasControl && nextIndex === undefined) {
        problems.push(problem(`${node.id}`, `节点 ${node.id} 缺少 next 控制边`, '把控制流接完整，最终接到返回节点'));
        continue;
      }
      if (outs.has('true') || outs.has('false')) {
        problems.push(problem(`${node.id}`, `值节点 ${node.id} 不能有 true / false 控制边`, '只有 BranchBool 可以分支'));
        continue;
      }
      const fields = valueSpec.fields || {};
      const channelOffset = 'channel' in fields ? resolveName(node, 'channel', deps.channels) * FOLD_STRIDE : 0;
      const attributeId = 'attribute' in fields ? resolveName(node, 'attribute', deps.attributes) : 0;
      const tagId = 'tag' in fields ? resolveName(node, 'tag', deps.tags) : 0;
      const configId = 'configKey' in fields ? resolveName(node, 'configKey', deps.configKeys) : 0;
      const inA = 'a' in valueSpec.inputs ? regOf[locateInput(index, 'a', valueSpec.inputs.a)] : 0;
      const inB = 'b' in valueSpec.inputs ? regOf[locateInput(index, 'b', valueSpec.inputs.b)] : 0;
      const inValue = 'value' in valueSpec.inputs ? regOf[locateInput(index, 'value', valueSpec.inputs.value)] : 0;
      const inMin = 'min' in valueSpec.inputs ? regOf[locateInput(index, 'min', T_FLOAT)] : 0;
      const inMax = 'max' in valueSpec.inputs ? regOf[locateInput(index, 'max', T_FLOAT)] : 0;
      const inCondition = 'condition' in valueSpec.inputs ? regOf[locateInput(index, 'condition', T_BOOL)] : 0;
      if (problems.length) continue;
      const d = regOf[index];
      let step;
      switch (name) {
        case 'ConstFloat': { const c = Math.fround(node.floatValue); step = () => { F[d] = c; return NEXT; }; break; }
        case 'ConstBool': { const c = node.boolValue ? 1 : 0; step = () => { B[d] = c; return NEXT; }; break; }
        case 'LoadAttrBase': step = () => { F[d] = ctx.base; return NEXT; }; break;
        case 'LoadChannelSum': step = () => { F[d] = ctx.folds[channelOffset + FOLD_SUM]; return NEXT; }; break;
        case 'LoadChannelProduct': step = () => { F[d] = ctx.folds[channelOffset + FOLD_PRODUCT]; return NEXT; }; break;
        case 'LoadChannelInvProduct': step = () => { F[d] = ctx.folds[channelOffset + FOLD_INV_PRODUCT]; return NEXT; }; break;
        case 'LoadChannelMin': step = () => { F[d] = ctx.folds[channelOffset + FOLD_COUNT] === 0 ? 0 : ctx.folds[channelOffset + FOLD_MIN]; return NEXT; }; break;
        case 'LoadChannelMax': step = () => { F[d] = ctx.folds[channelOffset + FOLD_COUNT] === 0 ? 0 : ctx.folds[channelOffset + FOLD_MAX]; return NEXT; }; break;
        case 'LoadChannelCount': step = () => { F[d] = ctx.folds[channelOffset + FOLD_COUNT]; return NEXT; }; break;
        case 'LoadSelfAttribute': step = () => { F[d] = ctx.selfCurrent[attributeId]; return NEXT; }; break;
        case 'LoadSelfAttributeBase': step = () => { F[d] = ctx.selfBase[attributeId]; return NEXT; }; break;
        case 'GetSelfTagCount': step = () => { F[d] = ctx.tagCounts[tagId]; return NEXT; }; break;
        case 'LoadProposedValue': step = () => { F[d] = ctx.proposed; return NEXT; }; break;
        case 'LoadPreviousValue': step = () => { F[d] = ctx.previous; return NEXT; }; break;
        case 'LoadTriggerOldValue': step = () => { F[d] = ctx.triggerOld; return NEXT; }; break;
        case 'LoadTriggerNewValue': step = () => { F[d] = ctx.triggerNew; return NEXT; }; break;
        case 'LoadEffectStack': step = () => { F[d] = ctx.stackCount; return NEXT; }; break;
        case 'LoadConfigFloat': step = () => { F[d] = ctx.config[configId]; return NEXT; }; break;
        case 'AddFloat': step = () => { F[d] = arith.add(F[inA], F[inB]); return NEXT; }; break;
        case 'SubFloat': step = () => { F[d] = arith.sub(F[inA], F[inB]); return NEXT; }; break;
        case 'MulFloat': step = () => { F[d] = arith.mul(F[inA], F[inB]); return NEXT; }; break;
        case 'DivFloat': step = () => { F[d] = arith.div(F[inA], F[inB]); return NEXT; }; break;
        case 'MinFloat': step = () => { F[d] = arith.min(F[inA], F[inB]); return NEXT; }; break;
        case 'MaxFloat': step = () => { F[d] = arith.max(F[inA], F[inB]); return NEXT; }; break;
        case 'ClampFloat': step = () => { F[d] = arith.min(arith.max(F[inValue], F[inMin]), F[inMax]); return NEXT; }; break;
        case 'AbsFloat': step = () => { F[d] = arith.abs(F[inValue]); return NEXT; }; break;
        case 'NegFloat': step = () => { F[d] = arith.neg(F[inValue]); return NEXT; }; break;
        case 'CompareGtFloat': step = () => { B[d] = F[inA] > F[inB] ? 1 : 0; return NEXT; }; break;
        case 'CompareGteFloat': step = () => { B[d] = F[inA] >= F[inB] ? 1 : 0; return NEXT; }; break;
        case 'CompareLtFloat': step = () => { B[d] = F[inA] < F[inB] ? 1 : 0; return NEXT; }; break;
        case 'CompareLteFloat': step = () => { B[d] = F[inA] <= F[inB] ? 1 : 0; return NEXT; }; break;
        case 'CompareEqFloat': step = () => { B[d] = F[inA] === F[inB] ? 1 : 0; return NEXT; }; break;
        case 'CompareNeFloat': step = () => { B[d] = F[inA] !== F[inB] ? 1 : 0; return NEXT; }; break;
        case 'AndBool': step = () => { B[d] = B[inA] & B[inB]; return NEXT; }; break;
        case 'OrBool': step = () => { B[d] = B[inA] | B[inB]; return NEXT; }; break;
        case 'NotBool': step = () => { B[d] = B[inValue] ^ 1; return NEXT; }; break;
        case 'SelectFloat': step = () => { F[d] = B[inCondition] ? F[inA] : F[inB]; return NEXT; }; break;
        case 'SkipWhen': step = () => (B[inCondition] ? HALT_SKIP : (F[d] = F[inValue], NEXT)); break;
        default: step = () => NEXT;
      }
      code[pc] = step;
      continue;
    }

    if (controlSpec.control === 'halt' || controlSpec.control === 'skip') {
      if (outs.size > 0) problems.push(problem(`${node.id}`, `终结节点 ${node.id} 不能再有控制边`, '删掉终结节点后面的控制边'));
    }
    if (controlSpec.control === 'jump') {
      if (nextIndex === undefined) { problems.push(problem(`${node.id}`, `Jump 节点 ${node.id} 缺少 next`, '给 Jump 指明跳转目标')); continue; }
      const to = pcOf[nextIndex];
      code[pc] = () => to;
    } else if (controlSpec.control === 'branch') {
      const condition = regOf[locateInput(index, 'condition', T_BOOL)];
      if (outs.has('next')) problems.push(problem(`${node.id}`, 'BranchBool 只能用 true / false 端口', '把 next 改成 true 或 false'));
      const trueIndex = outs.get('true');
      const falseIndex = outs.get('false');
      if (trueIndex === undefined || falseIndex === undefined) { problems.push(problem(`${node.id}`, `BranchBool 节点 ${node.id} 缺少 ${trueIndex === undefined ? 'true' : 'false'} 分支`, '两个分支都要接')); continue; }
      if (problems.length) continue;
      const whenTrue = pcOf[trueIndex];
      const whenFalse = pcOf[falseIndex];
      code[pc] = () => (B[condition] ? whenTrue : whenFalse);
    } else if (controlSpec.control === 'halt') {
      const wantsBool = controlSpec.result === T_BOOL;
      const value = regOf[locateInput(index, 'value', controlSpec.result)];
      if (kind === 'Validation' && !wantsBool) problems.push(problem(`${node.id}`, 'Validation 图必须返回布尔', '用 HaltReturnBool 结束'));
      if (kind === 'Formula' && wantsBool) problems.push(problem(`${node.id}`, 'Formula 图必须返回数值', '用 HaltReturnFloat 结束'));
      if (problems.length) continue;
      if (wantsBool) code[pc] = () => { retB = B[value]; return HALT_BOOL; };
      else code[pc] = () => { retF = F[value]; return HALT_FLOAT; };
    } else if (controlSpec.control === 'skip') {
      if (purpose !== 'magnitude') { problems.push(problem(`${node.id}`, 'HaltSkip 只能用于幅度图', '其他图用返回节点结束')); continue; }
      code[pc] = () => HALT_SKIP;
    }
  }
  if (problems.length) throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」不合法，共 ${problems.length} 处问题。`, problems);

  // 纯数据流图的输出是「没有下游的节点」，必须恰好一个：多一个就等于画了不参与计算的东西，少一个就无从取值。
  if (!hasControl) {
    const consumerCount = new Array(nodes.length).fill(0);
    for (const producer of producerOf.values()) consumerCount[producer] += 1;
    const sinks = order.filter((index) => consumerCount[index] === 0);
    if (sinks.length !== 1) {
      throw new ContractError('GAS.FORMULA.ERR.OutputCount', `公式图「${graphId}」有 ${sinks.length} 个输出节点（没有下游的节点），必须恰好 1 个。`,
        sinks.length === 0 ? [problem('valueEdges', '没有可以作为输出的节点', '补上产出结果的节点')]
          : sinks.map((index) => problem(nodes[index].id, '多出来的输出节点', '只保留一个终点；中间结果都要接到下游节点')));
    }
  }

  // 纯数据流图末尾隐式返回最后一个值；图里已经自带返回节点时就不再追加。
  const lastIndex = order[order.length - 1];
  const lastIsValue = Boolean(VALUE_GRAPH_OPS[resolveOp(nodes[lastIndex])]);
  const codeLength = order.length + (!hasControl && lastIsValue ? 1 : 0);
  if (!hasControl && lastIsValue) {
    const lastSpec = VALUE_GRAPH_OPS[resolveOp(nodes[lastIndex])];
    const register = regOf[lastIndex];
    const mismatch = kind === 'Validation' ? lastSpec.out !== T_BOOL : lastSpec.out !== T_FLOAT;
    if (mismatch) {
      throw new ContractError('GAS.FORMULA.ERR.InvalidGraph', `公式图「${graphId}」的 ${kind} 图必须以${kind === 'Validation' ? '布尔' : '数值'}结束。`,
        [problem(nodes[lastIndex].id, `最后一个节点产出的是 ${lastSpec.out}`, kind === 'Validation' ? '以比较节点结束' : '以算术节点结束')]);
    }
    if (kind === 'Validation') code[order.length] = () => { retB = B[register]; return HALT_BOOL; };
    else code[order.length] = () => { retF = F[register]; return HALT_FLOAT; };
  }
  for (let pc = 0; pc < codeLength; pc++) {
    if (!code[pc]) {
      throw new ContractError('GAS.FORMULA.ERR.IncompleteGraph', `公式图「${graphId}」在位置 ${pc} 没有可执行的指令。`, [problem('controlEdges', '控制流没有接到返回节点', '每条路径都要以返回节点或 HaltSkip 结束')]);
    }
  }

  // 给代码生成留一份解析后的图：名字都已经解析成整数，输入记的是生产者节点的下标。
  const positionOf = new Map(order.map((index, pc) => [index, pc]));
  const nextOf = (index, outs) => {
    const explicit = outs.get('next');
    if (explicit !== undefined) return explicit;
    if (hasControl) return -1;
    const following = positionOf.get(index) + 1;
    return following < order.length ? order[following] : -1;
  };
  const ir = nodes.map((node, index) => {
    const name = resolveOp(node);
    const spec = VALUE_GRAPH_OPS[name];
    const outs = controlOut[index];
    if (spec) {
      const fields = spec.fields || {};
      const entry = { op: name, out: spec.out, next: nextOf(index, outs) };
      for (const port in spec.inputs) {
        const producer = producerOf.get(`${index}:${port}`);
        if (producer !== undefined) entry[port] = producer;
      }
      if ('channel' in fields) entry.channel = resolve.channel ? resolve.channel(node.channel) : -1;
      if ('attribute' in fields) entry.attribute = resolve.attribute ? resolve.attribute(node.attribute) : -1;
      if ('tag' in fields) entry.tag = resolve.tag ? resolve.tag(node.tag) : -1;
      if ('configKey' in fields) entry.config = resolve.configKey ? resolve.configKey(node.configKey) : -1;
      if (name === 'ConstFloat') entry.constFloat = Math.fround(node.floatValue);
      if (name === 'ConstBool') entry.constBool = node.boolValue;
      return entry;
    }
    return {
      op: name,
      next: nextOf(index, outs),
      trueIdx: outs.get('true') ?? -1,
      falseIdx: outs.get('false') ?? -1,
      condition: producerOf.get(`${index}:condition`) ?? -1,
      value: producerOf.get(`${index}:value`) ?? (incoming[index].length === 1 ? incoming[index][0].from : -1),
    };
  });

  return {
    id: graphId,
    kind,
    purpose,
    deps,
    usedOps: [...usedOps],
    stats: { instructions: codeLength, floatRegisters: floatCount, boolRegisters: boolCount },
    arithmetic: arith,
    ir: { nodes: ir, entry: order[0], hasControl, implicitReturn: !hasControl && lastIsValue ? lastIndex : -1 },
    run(value) {
      ctx = value;
      let pc = 0;
      for (;;) {
        pc = code[pc]();
        if (pc >= 0) continue;
        if (pc === HALT_FLOAT) return retF;
        if (pc === HALT_BOOL) return retB === 1;
        return FORMULA_SKIP;
      }
    },
  };
}

/** 这张图用到了哪些引擎尚未确认的 op，供导出时列出「合同扩展清单」。 */
export function listUnconfirmedOps(program) {
  return program.usedOps
    .map((name) => ({ name, csharp: specOf(name).csharp || 'planned' }))
    .filter((entry) => entry.csharp !== 'confirmed');
}

/** 图里出现的 op 名单（已过别名）。 */
export function collectOps(graph) {
  return [...new Set(((graph && graph.nodes) || []).map((node) => resolveOp(node)))];
}
