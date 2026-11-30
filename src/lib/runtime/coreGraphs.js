/**
 * Core 标准图库。LudotsJS 侧的这一份和 C# Core Mod 里的 GAS/graphs.json 是同一批图，id 相同、内容相同。
 * 属性定义只需要引用图 id；导入旧数据时默认指向这里的 StandardStat。
 */
const edge = (from, to, toPort) => ({ from, to, toPort });
const next = (from, to) => ({ from, fromPort: 'next', to });
const branch = (from, port, to) => ({ from, fromPort: port, to });

export const STANDARD_STAT_GRAPH_ID = 'LudotsCore.Graph.Formula.StandardStat';
export const STRONGEST_SLOW_GRAPH_ID = 'LudotsCore.Graph.Formula.StrongestSlow';
export const CROSSED_TO_ZERO_GRAPH_ID = 'LudotsCore.Graph.Validation.CrossedToZero';
export const UNDYING_CLAMP_GRAPH_ID = 'LudotsCore.Graph.Formula.UndyingClamp';

/** 标准数值公式：(底数 + Σ固定值) × (1 + Σ百分比) × Π乘数。通道名：flat、pct_add、mul。 */
export const STANDARD_CHANNELS = Object.freeze({ flat: {}, pct_add: {}, mul: {} });

export const CORE_GRAPHS = Object.freeze({
  [STANDARD_STAT_GRAPH_ID]: {
    id: STANDARD_STAT_GRAPH_ID,
    kind: 'Formula',
    entry: 'base',
    nodes: [
      { id: 'base', op: 'LoadAttrBase' },
      { id: 'flat', op: 'LoadChannelSum', channel: 'flat' },
      { id: 'add', op: 'AddFloat' },
      { id: 'pct', op: 'LoadChannelSum', channel: 'pct_add' },
      { id: 'one', op: 'ConstFloat', floatValue: 1 },
      { id: 'pctTotal', op: 'AddFloat' },
      { id: 'mul', op: 'LoadChannelProduct', channel: 'mul' },
      { id: 'scaled', op: 'MulFloat' },
      { id: 'result', op: 'MulFloat' },
      { id: 'ret', op: 'HaltReturnFloat' },
    ],
    controlEdges: [
      next('base', 'flat'), next('flat', 'add'), next('add', 'pct'), next('pct', 'one'), next('one', 'pctTotal'),
      next('pctTotal', 'mul'), next('mul', 'scaled'), next('scaled', 'result'), next('result', 'ret'),
    ],
    valueEdges: [
      edge('base', 'add', 'a'), edge('flat', 'add', 'b'),
      edge('pct', 'pctTotal', 'a'), edge('one', 'pctTotal', 'b'),
      edge('add', 'scaled', 'a'), edge('pctTotal', 'scaled', 'b'),
      edge('scaled', 'result', 'a'), edge('mul', 'result', 'b'),
      edge('result', 'ret', 'value'),
    ],
  },
  [STRONGEST_SLOW_GRAPH_ID]: {
    id: STRONGEST_SLOW_GRAPH_ID,
    kind: 'Formula',
    entry: 'base',
    nodes: [
      { id: 'base', op: 'LoadAttrBase' },
      { id: 'count', op: 'LoadChannelCount', channel: 'slow' },
      { id: 'zero', op: 'ConstFloat', floatValue: 0 },
      { id: 'one', op: 'ConstFloat', floatValue: 1 },
      { id: 'has', op: 'CompareGtFloat' },
      { id: 'br', op: 'BranchBool' },
      { id: 'max', op: 'LoadChannelMax', channel: 'slow' },
      { id: 'slowFactor', op: 'SubFloat' },
      { id: 'slowed', op: 'MulFloat' },
      { id: 'retSlow', op: 'HaltReturnFloat' },
      { id: 'retFull', op: 'HaltReturnFloat' },
    ],
    controlEdges: [
      next('base', 'count'), next('count', 'zero'), next('zero', 'one'), next('one', 'has'), next('has', 'br'),
      branch('br', 'true', 'max'), next('max', 'slowFactor'), next('slowFactor', 'slowed'), next('slowed', 'retSlow'),
      branch('br', 'false', 'retFull'),
    ],
    valueEdges: [
      edge('count', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'),
      edge('one', 'slowFactor', 'a'), edge('max', 'slowFactor', 'b'),
      edge('base', 'slowed', 'a'), edge('slowFactor', 'slowed', 'b'),
      edge('slowed', 'retSlow', 'value'), edge('base', 'retFull', 'value'),
    ],
  },
  [CROSSED_TO_ZERO_GRAPH_ID]: {
    id: CROSSED_TO_ZERO_GRAPH_ID,
    kind: 'Validation',
    entry: 'old',
    nodes: [
      { id: 'old', op: 'LoadTriggerOldValue' },
      { id: 'zero', op: 'ConstFloat', floatValue: 0 },
      { id: 'yes', op: 'ConstBool', boolValue: true },
      { id: 'no', op: 'ConstBool', boolValue: false },
      { id: 'oldPos', op: 'CompareGtFloat' },
      { id: 'brOld', op: 'BranchBool' },
      { id: 'new', op: 'LoadTriggerNewValue' },
      { id: 'newNonPos', op: 'CompareLteFloat' },
      { id: 'brNew', op: 'BranchBool' },
      { id: 'retYes', op: 'HaltReturnBool' },
      { id: 'retNo', op: 'HaltReturnBool' },
    ],
    controlEdges: [
      next('old', 'zero'), next('zero', 'yes'), next('yes', 'no'), next('no', 'oldPos'), next('oldPos', 'brOld'),
      branch('brOld', 'true', 'new'), branch('brOld', 'false', 'retNo'),
      next('new', 'newNonPos'), next('newNonPos', 'brNew'),
      branch('brNew', 'true', 'retYes'), branch('brNew', 'false', 'retNo'),
    ],
    valueEdges: [
      edge('old', 'oldPos', 'a'), edge('zero', 'oldPos', 'b'), edge('oldPos', 'brOld', 'condition'),
      edge('new', 'newNonPos', 'a'), edge('zero', 'newNonPos', 'b'), edge('newNonPos', 'brNew', 'condition'),
      edge('yes', 'retYes', 'value'), edge('no', 'retNo', 'value'),
    ],
  },
  [UNDYING_CLAMP_GRAPH_ID]: {
    id: UNDYING_CLAMP_GRAPH_ID,
    kind: 'Formula',
    entry: 'undying',
    nodes: [
      { id: 'undying', op: 'GetSelfTagCount', tag: 'Status.Undying' },
      { id: 'zero', op: 'ConstFloat', floatValue: 0 },
      { id: 'one', op: 'ConstFloat', floatValue: 1 },
      { id: 'has', op: 'CompareGtFloat' },
      { id: 'proposed', op: 'LoadProposedValue' },
      { id: 'floored', op: 'MaxFloat' },
      { id: 'br', op: 'BranchBool' },
      { id: 'retFloor', op: 'HaltReturnFloat' },
      { id: 'retRaw', op: 'HaltReturnFloat' },
    ],
    controlEdges: [
      next('undying', 'zero'), next('zero', 'one'), next('one', 'has'), next('has', 'proposed'),
      next('proposed', 'floored'), next('floored', 'br'),
      branch('br', 'true', 'retFloor'), branch('br', 'false', 'retRaw'),
    ],
    valueEdges: [
      edge('undying', 'has', 'a'), edge('zero', 'has', 'b'), edge('has', 'br', 'condition'),
      edge('proposed', 'floored', 'a'), edge('one', 'floored', 'b'),
      edge('floored', 'retFloor', 'value'), edge('proposed', 'retRaw', 'value'),
    ],
  },
});
