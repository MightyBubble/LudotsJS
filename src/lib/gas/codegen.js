/**
 * 代码生成。把一张图编成一段直线 JavaScript 源码。
 *
 * 闭包版每个节点是一次间接调用；这里把整张图摊平成局部变量和算术表达式，JS 引擎可以把它整个内联进系统的批量循环，
 * 逐指令的间接调用就没有了。
 *
 * 两种形式：
 *   - 内联（emitFormula）：编成给 out 赋值的语句序列，长在系统的循环体里。用于属性公式、变体、钳制图。
 *   - 函数（emitFunction）：编成带 return 的函数体。用于 Live 幅度图，HaltSkip 编成 return SKIP。
 *
 * 控制流沿图展开：分支两边都走到返回就编成 if / else；两边落到同一个汇合点就各编各的、汇合点只编一次；
 * 两条路径去不同的地方，只要后续都以返回结束，就把后续各自编进分支里。展开的语句数有上限，超了返回 null，
 * 调用方退回闭包版。两边的算术逐位相同：严格模式每个运算后 Math.fround。
 */
const STAT_OF = {
  LoadChannelSum: 's', LoadChannelProduct: 'p', LoadChannelInvProduct: 'i', LoadChannelMin: 'n', LoadChannelMax: 'x', LoadChannelCount: 'c',
};
const COMPARE = {
  CompareGtFloat: '>', CompareGteFloat: '>=', CompareLtFloat: '<', CompareLteFloat: '<=', CompareEqFloat: '===', CompareNeFloat: '!==',
};
const ARITH = { AddFloat: '+', SubFloat: '-', MulFloat: '*', DivFloat: '/' };
// 展开后的语句数上限。带汇合点的图会沿路径展开，超了就不值得编。
const STATEMENT_BUDGET = 800;

const indent = (lines) => lines.map((line) => `  ${line}`);

let available;
/** 浏览器的内容安全策略可能禁止 new Function，这里探一次。 */
export function codegenAvailable() {
  if (available === undefined) {
    try {
      new Function('return 1');
      available = true;
    } catch (error) {
      available = false;
    }
  }
  return available;
}

export function compileGenerated(parameters, body) {
  return new Function(...parameters, body);
}

/**
 * naming 负责把「读什么」变成表达式字符串。没有的读法不提供，遇到就编不了。
 *   { attrBase(), channel(通道下标, 统计量), selfCurrent(属性编号), selfBase(属性编号), tag(标签编号),
 *     proposed(), previous(), stack(), config(参数下标) }
 */
function emit(program, naming, mode) {
  const ir = program.ir;
  if (!ir) return null;
  const nodes = ir.nodes;
  const strict = program.arithmetic.strict;
  const channels = new Set();
  let budget = STATEMENT_BUDGET;

  const wrap = (a, op, b) => (strict ? `FR(${a} ${op} ${b})` : `(${a} ${op} ${b})`);
  const call = (fn, ...args) => (typeof fn === 'function' ? fn(...args) : null);

  // 没有输入的节点直接内联成表达式。
  const leaf = (index) => {
    const node = nodes[index];
    switch (node.op) {
      case 'ConstFloat': return String(node.constFloat);
      case 'ConstBool': return node.constBool ? 'true' : 'false';
      case 'LoadAttrBase': return call(naming.attrBase);
      case 'LoadChannelSum': case 'LoadChannelProduct': case 'LoadChannelInvProduct':
      case 'LoadChannelMin': case 'LoadChannelMax': case 'LoadChannelCount': {
        const stat = STAT_OF[node.op];
        channels.add(`${node.channel}:${stat}`);
        return call(naming.channel, node.channel, stat);
      }
      case 'LoadSelfAttribute': return call(naming.selfCurrent, node.attribute);
      case 'LoadSelfAttributeBase': return call(naming.selfBase, node.attribute);
      case 'GetSelfTagCount': return call(naming.tag, node.tag);
      case 'LoadProposedValue': return call(naming.proposed);
      case 'LoadPreviousValue': return call(naming.previous);
      case 'LoadEffectStack': return call(naming.stack);
      case 'LoadConfigFloat': return call(naming.config, node.config);
      default: return null;
    }
  };

  const ref = (index) => {
    const inline = leaf(index);
    return inline === null ? `r${index}` : inline;
  };

  const expression = (index) => {
    const node = nodes[index];
    if (ARITH[node.op]) return wrap(ref(node.a), ARITH[node.op], ref(node.b));
    switch (node.op) {
      case 'MinFloat': return `Math.min(${ref(node.a)}, ${ref(node.b)})`;
      case 'MaxFloat': return `Math.max(${ref(node.a)}, ${ref(node.b)})`;
      case 'ClampFloat': return `Math.min(Math.max(${ref(node.value)}, ${ref(node.min)}), ${ref(node.max)})`;
      case 'AbsFloat': return `Math.abs(${ref(node.value)})`;
      case 'NegFloat': return `(-${ref(node.value)})`;
      case 'CompareGtFloat': case 'CompareGteFloat': case 'CompareLtFloat': case 'CompareLteFloat':
      case 'CompareEqFloat': case 'CompareNeFloat':
        return `(${ref(node.a)} ${COMPARE[node.op]} ${ref(node.b)})`;
      case 'AndBool': return `(${ref(node.a)} && ${ref(node.b)})`;
      case 'OrBool': return `(${ref(node.a)} || ${ref(node.b)})`;
      case 'NotBool': return `(!${ref(node.value)})`;
      case 'SelectFloat': return `(${ref(node.condition)} ? ${ref(node.a)} : ${ref(node.b)})`;
      // SkipWhen 只在幅度图里合法，而幅度图的生成版是函数形式，SKIP 是它的参数。内联形式编不了，交回闭包版。
      case 'SkipWhen': return mode === 'function' ? `(${ref(node.condition)} ? SKIP : ${ref(node.value)})` : null;
      default: return null;
    }
  };

  const isFunction = mode === 'function';
  const haltValue = (expr) => (isFunction ? `return ${expr};` : `out = ${expr};`);

  // 从一个节点沿控制流往下编。返回 { lines, exit }：exit 是 'halt'（每条路径都已返回）或落到的下一个节点。
  const region = (start) => {
    const lines = [];
    let index = start;
    for (;;) {
      if (--budget < 0) return null;
      const node = nodes[index];
      if (node.op === 'BranchBool') {
        const condition = ref(node.condition);
        const whenTrue = region(node.trueIdx);
        const whenFalse = region(node.falseIdx);
        if (!whenTrue || !whenFalse) return null;
        const bothHalt = whenTrue.exit === 'halt' && whenFalse.exit === 'halt';
        const sameMerge = whenTrue.exit === whenFalse.exit;
        if (bothHalt || sameMerge) {
          lines.push(`if (${condition}) {`, ...indent(whenTrue.lines), '} else {', ...indent(whenFalse.lines), '}');
          if (bothHalt) return { lines, exit: 'halt' };
          index = whenTrue.exit;
          continue;
        }
        // 两边落到不同的地方：一边已经返回，就接着编另一边的后续；否则把两边各自的后续编进分支。
        if (whenFalse.exit === 'halt' || whenTrue.exit === 'halt') {
          const fallsThrough = whenFalse.exit === 'halt' ? whenTrue : whenFalse;
          lines.push(`if (${condition}) {`, ...indent(whenTrue.lines), '} else {', ...indent(whenFalse.lines), '}');
          index = fallsThrough.exit;
          continue;
        }
        const trueTail = region(whenTrue.exit);
        const falseTail = region(whenFalse.exit);
        if (!trueTail || !falseTail || trueTail.exit !== 'halt' || falseTail.exit !== 'halt') return null;
        lines.push(`if (${condition}) {`, ...indent(whenTrue.lines), ...indent(trueTail.lines), '} else {', ...indent(whenFalse.lines), ...indent(falseTail.lines), '}');
        return { lines, exit: 'halt' };
      }
      if (node.op === 'HaltReturnFloat') {
        lines.push(haltValue(ref(node.value)));
        return { lines, exit: 'halt' };
      }
      if (node.op === 'HaltReturnBool') {
        if (!isFunction) return null;
        lines.push(`return ${ref(node.value)};`);
        return { lines, exit: 'halt' };
      }
      if (node.op === 'HaltSkip') {
        if (!isFunction) return null;
        lines.push('return SKIP;');
        return { lines, exit: 'halt' };
      }
      if (node.op === 'Jump') { index = node.next; continue; }
      if (leaf(index) === null) {
        const expr = expression(index);
        if (expr === null) return null;
        lines.push(`const r${index} = ${expr};`);
      }
      if (node.next >= 0) { index = node.next; continue; }
      if (index === ir.implicitReturn) {
        lines.push(haltValue(ref(index)));
        return { lines, exit: 'halt' };
      }
      return null;
    }
  };

  const emitted = region(ir.entry);
  if (!emitted || emitted.exit !== 'halt') return null;
  return { statements: emitted.lines, channels: [...channels].map((key) => key.split(':').map(Number)) };
}

/** 内联形式：给 out 赋值的语句。编不了返回 null。 */
export function emitFormula(program, naming) {
  return emit(program, naming, 'inline');
}

/** 函数形式：带 return 的语句，HaltSkip 编成 return SKIP。编不了返回 null。 */
export function emitFunction(program, naming) {
  return emit(program, naming, 'function');
}
