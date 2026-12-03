#!/usr/bin/env node
/**
 * 一次性数据迁移：原型期两代形状的 GAS 数据 → 最终形状。
 *
 * 旧数据长什么样（2025-11 的原型）：
 *   属性    第一代 keys[] + input_mappings，第二代 aggregation_inputs（五个加成区）；都算「底数 + 若干加成」的聚合属性
 *   修饰器  「曲线图 + 输入映射 → 输出到属性的某个键」，带 max_trigger_times / input_step_size 这些旧字段；曲线运行时从未实现
 *   数据图  画布节点是旧的黑板节点（blackboard_get / number / multiply…），不是合同算子
 * 迁移后：属性 = Computed + 标准三通道 + StandardStat；修饰器 = 目标通道 + 求值时机 + 一种幅度来源；
 *        幅度图用合同算子重画。每一条怎么迁、丢了什么，全部写进迁移日志。
 *
 * 用法：node scripts/migrations/gas-final-shape.mjs <备份目录> <输出目录>
 * 只读备份目录，只写输出目录（每个实体一份「要写回的记录」+「要新建的记录」+ 迁移日志），不直接碰后端。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTRACT_NODE_SPECS } from '../../src/lib/runtime/gasGraphAuthoring.js';
import { STANDARD_CHANNELS, STANDARD_STAT_GRAPH_ID } from '../../src/lib/runtime/coreGraphs.js';

// ── 表达式 → 合同画布 ────────────────────────────────────────────────────────

const tag = (path) => ['GetSelfTagCount', { tag: path }];
const cfg = (key) => ['LoadConfigFloat', { configKey: key }];
const stack = () => ['LoadEffectStack'];
const self = (attribute) => ['LoadSelfAttribute', { attribute }];
const num = (value) => ['ConstFloat', { floatValue: value }];
const [add, sub, mul, div, min, max] = ['AddFloat', 'SubFloat', 'MulFloat', 'DivFloat', 'MinFloat', 'MaxFloat'].map((op) => (...args) => [op, ...args]);
const channelSum = (channel) => ['LoadChannelSum', { channel }];
const base = () => ['LoadAttrBase'];

/**
 * 把表达式树画成数据流画布。叶子写成 [op, 参数对象]，带输入的节点写成 [op, ...子表达式]。
 * 节点类型就是编译器 op 名，位置按深度从左到右排。
 */
export function buildCanvas(expr) {
  const nodes = [];
  const connections = [];
  const depths = new Map();
  let counter = 0;
  const build = (tree) => {
    const [op, ...args] = tree;
    const spec = CONTRACT_NODE_SPECS[op];
    if (!spec) throw new Error(`合同里没有算子 ${op}`);
    if (spec.inputs.length && spec.inputs.length !== args.length) throw new Error(`${op} 要 ${spec.inputs.length} 个输入，给了 ${args.length} 个`);
    const children = spec.inputs.map((_, index) => build(args[index]));
    const id = `${op}${counter++}`;
    depths.set(id, children.length ? 1 + Math.max(...children.map((child) => depths.get(child))) : 0);
    nodes.push({
      id, type: op,
      data: spec.inputs.length ? {} : { ...(args[0] || {}) },
      inputs: spec.inputs.map(({ id: port, label, type }) => ({ id: port, label, type })),
      outputs: spec.outputs.map(({ id: port, label, type }) => ({ id: port, label, type })),
    });
    spec.inputs.forEach(({ id: port }, index) => connections.push({ id: `c${connections.length}`, fromNode: children[index], fromPort: 'value', toNode: id, toPort: port }));
    return id;
  };
  const root = build(expr);
  const maxDepth = depths.get(root);
  // 分层排版：叶子在左，按数据流向右；有输入的节点对齐到各输入的平均高度，同一列里不重叠。
  const sourceOf = (node, port) => connections.find((edge) => edge.toNode === node && edge.toPort === port).fromNode;
  const y = new Map();
  const lastAtDepth = new Map();
  let leaf = 0;
  for (const node of nodes) {
    const depth = depths.get(node.id);
    const inputs = CONTRACT_NODE_SPECS[node.type].inputs;
    const wanted = inputs.length
      ? inputs.reduce((sum, { id: port }) => sum + y.get(sourceOf(node.id, port)), 0) / inputs.length
      : 80 + 150 * leaf++;
    const rowY = Math.max(wanted, (lastAtDepth.get(depth) ?? -90) + 150);
    lastAtDepth.set(depth, rowY);
    y.set(node.id, rowY);
    node.position = { x: 80 + depth * 220, y: Math.round(rowY) };
  }
  nodes.push({ id: 'output_number', type: 'output_number', position: { x: 80 + (maxDepth + 1) * 220, y: Math.round(y.get(root)) }, data: {}, inputs: [{ id: 'value', label: '返回值', type: 'number' }], outputs: [], locked: true });
  connections.push({ id: `c${connections.length}`, fromNode: root, fromPort: 'value', toNode: 'output_number', toPort: 'value' });
  return { nodes, connections, blackboard: {}, outputs: [] };
}

/** 用合同算子画好的数据图记录。extra 保留旧记录里要原样带过去的字段。 */
export function contractGraph({ graph_id, name, description, usage = 'curve', expr }, extra = {}) {
  return {
    ...extra, graph_id, name, description, usage, return_type: 'number', input_parameters: [],
    graph_definition: JSON.stringify(buildCanvas(expr)),
  };
}

// ── 迁移方案 ────────────────────────────────────────────────────────────────

const LEVEL = 'Level.LevelUp';

/** 新画的幅度图：每条修饰器一张，常量直接烘进图里。 */
const MAGNITUDE_GRAPHS = [
  { graph_id: 'armor_per_level', name: '护甲等级成长', description: '每级 +3.5 护甲（读 Level.LevelUp 的层数）', expr: mul(num(3.5), tag(LEVEL)) },
  { graph_id: 'attack_damage_per_level', name: '攻击力等级成长', description: '每级 +3 攻击力（读 Level.LevelUp 的层数）', expr: mul(num(3), tag(LEVEL)) },
  { graph_id: 'mf_passive_bonus', name: '厄运连击加成', description: '每层 Buff.MFPassive 标签 +5 攻击力', expr: mul(num(5), tag('Buff.MFPassive')) },
  { graph_id: 'lux_passive_bonus', name: '光明之触加成', description: '50 + 30 × 技能等级（技能等级是所属效果的配置参数 skill_level）', expr: add(num(50), mul(num(30), cfg('skill_level'))) },
  { graph_id: 'garen_health_per_level', name: '坚毅生命成长', description: '2 + 0.5 × 等级 的生命加成', expr: add(num(2), mul(num(0.5), tag(LEVEL))) },
  { graph_id: 'health_per_level', name: '生命值等级成长', description: '每级 +85 生命值（读 Level.LevelUp 的层数）', expr: mul(num(85), tag(LEVEL)) },
  { graph_id: 'attack_power_per_level', name: '攻击力成长·每级 2 点', description: '每级 +2 攻击力（读 Level.LevelUp 的层数）', expr: mul(num(2), tag(LEVEL)) },
  { graph_id: 'health_player_level', name: '等级生命加成', description: '每级 +50 生命值（读 Level.LevelUp 的层数）', expr: mul(num(50), tag(LEVEL)) },
  { graph_id: 'move_speed_per_speed_tag', name: '速度标签移速', description: '每 2 个 Status.Speed 标签 +30 移动速度（合同没有取整算子，按每个标签 +15 线性计算）', expr: div(mul(num(30), tag('Status.Speed')), num(2)) },
  { graph_id: 'attack_power_per_buff_tag', name: 'Buff 标签攻击力', description: '每 3 个 Status.Buff 标签 +15% 攻击力，最多 5 次（75%）', expr: min(div(mul(num(0.15), tag('Status.Buff')), num(3)), num(0.75)) },
];

/**
 * 旧数据图重画成合同图。按 graph_id 找；不在表里的原样保留。
 * skill_damage_with_ap 原来登记成 attribute_calculation，但它读的是外部输入和另一个属性，是幅度图：改成 curve。
 */
const REDRAWN_GRAPHS = {
  attack_damage_calc: { expr: add(base(), channelSum('flat')), usage: 'attribute_calculation' },
  hero_stat_growth: { expr: add(cfg('base_value'), mul(cfg('growth_per_level'), cfg('hero_level'))) },
  buff_stack_scaling: { expr: mul(stack(), num(5)) },
  skill_damage_per_level: { expr: add(num(50), mul(num(30), cfg('skill_level'))) },
  skill_damage_with_ap: { expr: add(cfg('base_damage'), mul(self('ability_power'), num(0.6))), usage: 'curve' },
};

/** 旧修饰器引用了、但标签表里没有的标签：按旧键名 tag_count_<路径> 补建。 */
const MISSING_TAGS = [
  { name: 'Speed', full_path: 'Status.Speed', parent_path: 'Status', description: '速度状态：每 2 个标签 +30 移动速度' },
  { name: 'Buff', full_path: 'Status.Buff', parent_path: 'Status', description: '增益状态：每 3 个标签 +15% 攻击力' },
];

/**
 * 每条旧修饰器的去向，按旧记录的 modifier_name 找。没列出的（重名的按 id 区分）停用。
 *   graph      画一张新幅度图，Live 求值
 *   snapshot   画一张新幅度图，施加时求值一次
 *   inactive   无法在最终合同里表达：保留成合法形状但停用，原因写进 description
 */
const MODIFIER_PLANS = {
  '英雄等级-护甲成长': { graph: 'armor_per_level', notes: ['旧图 hero_stat_growth 里的 base_value（读 armor 的底数）不迁移：底数本来就在属性自己的 Base 里，再算一遍会翻倍。'] },
  '英雄等级-攻击力成长': { graph: 'attack_damage_per_level', notes: ['旧图里的 base_value（读 attack_damage 的底数）不迁移，理由同上。'] },
  '赏金被动-厄运连击': { graph: 'mf_passive_bonus', notes: ['旧输入 buff_stacks = 标签 Buff.MFPassive 的计数，保留为 GetSelfTagCount。'] },
  '拉克丝被动-光明之触': { snapshot: 'lux_passive_bonus', notes: ['旧输入 skill_level 是常量 1，改成所属效果的配置参数 skill_level（引用它的效果要在 configParams 里声明）。', 'max_trigger_times = 1 没有对应物：最终模型里「只触发一次」由技能的执行项控制，不在修饰器上。'] },
  '盖伦被动-坚毅': { graph: 'garen_health_per_level', notes: ['旧配置的实际行为是给 health 加 bonus_hp（最大生命加成），和描述「持续回复生命值」不是一回事；按配置迁移，描述保持原样。'] },
  '英雄等级-生命值成长': { graph: 'health_per_level', notes: ['旧图里的 base_value（读 health 的底数）不迁移，理由同上。'] },
  '等级攻击力加成': { graph: 'attack_power_per_level', notes: ['旧曲线图 2312 是空图、输入常量为 0，没有可迁移的公式；按描述「每级增加 2 点攻击力」重建为 2 × 等级标签数。'] },
  '等级生命值加成': { graph: 'health_player_level', notes: ['旧输入 player_level 是黑板键；最终模型里表达「随等级变化」的方式是读 Level.LevelUp 的层数。', 'linear_curve 曲线运行时从未实现，按描述「每级增加 50 点生命值」迁移。'] },
  '速度标签移动加成': { graph: 'move_speed_per_speed_tag', notes: ['旧 input_step_size = 2（每 2 个标签一档）：合同没有取整算子，按每个标签 +15 线性迁移。', '标签 Status.Speed 在标签表里不存在，按旧键名 tag_count_Status_Speed 补建。'] },
  'Buff标签攻击力提升': { graph: 'attack_power_per_buff_tag', notes: ['旧输出到 attack_power_multiply_zone，按「增加 15% 攻击力」迁到 pct_add 通道。', 'max_trigger_times = 5 表达为幅度图里的上限 0.75。', '标签 Status.Buff 在标签表里不存在，按旧键名 tag_count_Status_Buff 补建。'] },
  '装备品质防御加成': { inactive: '原曲线 exponential_curve（随装备品质指数增长）在最终合同里没有幂运算算子，无法表达；暂按常量 5 保留。需要指数请给合同补 PowFloat，或改用分段图。', const_value: 5, notes: ['linear / exponential 曲线运行时从未实现，这条的公式只存在于名字里。'] },
};

/**
 * 属性 id 重复时谁改名：先创建的保留 id，后来重复的那条按它自己的名称另起一个。
 * 表里没有的重复一律报错停下来——改名是人的决定，不替人拍板。
 */
const DUPLICATE_RENAMES = {
  '6918863e4c9f1999d4c4db9d': 'hero_health',
};

const note = (entity, id, text) => ({ entity, id, text });

// ── 各实体的迁移 ────────────────────────────────────────────────────────────

/** 第二代的五个加成区 → 标准三通道。 */
const ZONE_TO_CHANNEL = { add_zone: 'flat', multiply_zone: 'pct_add', flat_add_zone: 'flat', final_multiply_zone: 'mul' };

export function migrateAttribute(record, notes) {
  const id = record.attribute_id;
  if (typeof id !== 'string' || !id) throw new Error('旧属性缺少 attribute_id');
  if (!Number.isFinite(record.default_base_value)) throw new Error(`旧属性 ${id} 没有 default_base_value，没法决定底数`);
  const generation = Array.isArray(record.keys) ? '第一代（keys + input_mappings）' : record.aggregation_inputs ? '第二代（aggregation_inputs）' : null;
  if (!generation) throw new Error(`旧属性 ${id} 不是任何一代已知形状`);
  notes.push(note('Attribute', id, `形状：${generation} → Computed + 标准三通道（flat / pct_add / mul）+ ${STANDARD_STAT_GRAPH_ID}`));
  if (record.keys) {
    notes.push(note('Attribute', id, `旧键 ${record.keys.map((key) => key.name).join('、')} 不再需要：底数进 Base，加成进通道。`));
  }
  const zones = Object.keys(record.aggregation_inputs || {}).filter((zone) => zone !== 'base_value');
  if (zones.length) {
    const flatAdd = zones.includes('flat_add_zone') ? '。flat_add_zone 旧的是乘完再加，现在和 add_zone 一起先进 flat 再乘' : '';
    notes.push(note('Attribute', id, `加成区对应：${zones.map((zone) => `${zone} → ${ZONE_TO_CHANNEL[zone] || '?'}`).join('，')}${flatAdd}。`));
  }
  const graphId = record.final_calculation_data_graph_id;
  if (graphId) notes.push(note('Attribute', id, `旧公式图 ${graphId} 不再被引用：聚合公式统一用 StandardStat。`));

  const constraints = {};
  const clamp = record.clamp_config || {};
  if (clamp.min_value !== null && clamp.min_value !== undefined) constraints.min = { const: clamp.min_value };
  if (clamp.max_value !== null && clamp.max_value !== undefined) constraints.max = { const: clamp.max_value };
  const clampKeys = [clamp.min_key, clamp.max_key].filter((key) => key);
  if (clampKeys.length) notes.push(note('Attribute', id, `旧钳制引用的键 ${clampKeys.join('、')} 在最终模型里没有对应物，未迁移。`));
  else if (clamp.enabled) notes.push(note('Attribute', id, '旧钳制配置是打开的但没有填任何上下限，没有可迁移的内容。'));
  const recovery = record.recovery_config || {};
  if (Object.values(recovery).some((value) => value !== null && value !== undefined && value !== false)) {
    notes.push(note('Attribute', id, '旧回复配置未迁移：持续回复在最终模型里是带 periodTicks 的周期效果，不再挂在属性上。'));
  }
  return {
    attribute_id: id, name: record.name ?? id, description: record.description ?? '',
    mode: 'Computed', default_base_value: record.default_base_value,
    channels: { ...STANDARD_CHANNELS }, calc_graph_id: STANDARD_STAT_GRAPH_ID,
    ...(Object.keys(constraints).length ? { constraints } : {}),
  };
}

/**
 * 旧修饰器的目标属性和通道。第一代直接写 target_attribute_id + output_key；第二代只有 output_blackboard_aggregation_key，
 * 形如「属性id_加成区」（defense_flat_add_zone、attack_power_multiply_zone）。
 */
export function targetOf(record, attributeIds) {
  if (record.target_attribute_id) {
    const key = record.output_key || '';
    const zone = ZONE_TO_CHANNEL[key.replace(/^(base|bonus)_/, '')] ? key.replace(/^(base|bonus)_/, '') : null;
    return { attribute: record.target_attribute_id, channel: zone ? ZONE_TO_CHANNEL[zone] : 'flat' };
  }
  const key = record.output_blackboard_aggregation_key || '';
  const attribute = [...attributeIds].sort((a, b) => b.length - a.length).find((id) => key.startsWith(`${id}_`));
  if (!attribute) throw new Error(`旧修饰器 ${record.modifier_name} 的输出键「${key}」解析不出目标属性`);
  return { attribute, channel: ZONE_TO_CHANNEL[key.slice(attribute.length + 1)] || 'flat' };
}

export function migrateModifier(record, notes, { duplicateSuffix = '', attributeIds = [] } = {}) {
  const name = record.modifier_name;
  if (typeof name !== 'string' || !name) throw new Error('旧修饰器缺少 modifier_name');
  const plan = MODIFIER_PLANS[name];
  const modifier_name = `${name}${duplicateSuffix}`;
  const id = record.id;
  const target = targetOf(record, attributeIds);
  const out = { modifier_name, description: record.description ?? '', target_attribute_id: target.attribute, channel: target.channel };
  if (!record.target_attribute_id) notes.push(note('ModifierDefinition', id, `目标从旧输出键 ${record.output_blackboard_aggregation_key} 解析：${target.attribute} 的 ${target.channel} 通道。`));
  const legacyNotes = [];
  if (record.curve_data_graph_id && !REDRAWN_GRAPHS[record.curve_data_graph_id]) legacyNotes.push(`旧曲线图 ${record.curve_data_graph_id}（空图或未重画）`);
  if (record.max_trigger_times !== null && record.max_trigger_times !== undefined && !plan?.notes?.some((text) => text.includes('max_trigger_times'))) legacyNotes.push(`max_trigger_times = ${record.max_trigger_times}（最终模型里没有对应物，未迁移）`);
  if (record.input_step_size !== null && record.input_step_size !== undefined && !plan?.notes?.some((text) => text.includes('input_step_size'))) legacyNotes.push(`input_step_size = ${record.input_step_size}（未迁移）`);

  if (!plan) {
    // 不在方案表里的：原曲线图是空图、没有输入，也没有描述可依据 —— 保留成合法形状并停用。
    out.eval_mode = 'Snapshot';
    out.source_kind = 'const';
    out.const_value = 0;
    out.is_active = false;
    out.description = `${out.description}（迁移：原曲线图 ${record.curve_data_graph_id ?? '未指定'} 是空图，无法恢复原意；已停用，补全幅度后启用，或直接删除。）`;
    notes.push(note('ModifierDefinition', id, `${modifier_name}：旧曲线图为空、无输入映射，迁成常量 0 并停用。`));
  } else if (plan.inactive) {
    out.eval_mode = 'Snapshot';
    out.source_kind = 'const';
    out.const_value = plan.const_value;
    out.is_active = false;
    out.description = `${out.description}（迁移：${plan.inactive}）`;
    notes.push(note('ModifierDefinition', id, `${modifier_name}：无法表达，迁成常量 ${plan.const_value} 并停用。`));
  } else {
    const graphId = plan.graph || plan.snapshot;
    out.eval_mode = plan.graph ? 'Live' : 'Snapshot';
    out.source_kind = 'graph';
    out.magnitude_graph_id = graphId;
    out.is_active = record.is_active !== false;
    notes.push(note('ModifierDefinition', id, `${modifier_name}：${out.target_attribute_id}.${out.channel} ← 幅度图 ${graphId}（${out.eval_mode}）`));
  }
  if (plan?.notes) for (const text of plan.notes) notes.push(note('ModifierDefinition', id, text));
  if (target.attribute === 'health' && record.target_attribute_id === 'health' && record.output_key) {
    notes.push(note('ModifierDefinition', id, '目标 health 原来有两条同 id 记录；这条按旧键名属于已改名的那条。现在指向保留下来的 health（1000 那条），如果本意是另一条，请把目标改成它的名字。'));
  }
  if (legacyNotes.length) notes.push(note('ModifierDefinition', id, `未迁移的旧字段：${legacyNotes.join('；')}`));
  if (record.curve_data_graph_id && REDRAWN_GRAPHS[record.curve_data_graph_id]) notes.push(note('ModifierDefinition', id, `不再引用旧曲线图 ${record.curve_data_graph_id}：常量已烘进自己的幅度图；那张图也重画成了合同图，可以继续给别的修饰器用。`));
  return out;
}

export function migrateGraph(record, notes) {
  const id = record.graph_id;
  const plan = REDRAWN_GRAPHS[id];
  if (plan) {
    notes.push(note('DataGraph', id, `用合同算子重画，用途 ${plan.usage || 'curve'}${record.usage !== (plan.usage || 'curve') ? `（原来是 ${record.usage}）` : ''}。`));
    return { id: record.id, body: contractGraph({ graph_id: id, name: record.name, description: record.description, usage: plan.usage, expr: plan.expr }) };
  }
  if (record.usage === 'general') return null;
  // 合同用途但画布是空的：没有输出，编不过，也没有任何东西引用它 —— 退回 general，不进合同。
  let def = record.graph_definition;
  if (typeof def === 'string') { try { def = JSON.parse(def); } catch { def = null; } }
  if (def && Array.isArray(def.nodes) && def.nodes.length === 0) {
    notes.push(note('DataGraph', id, `「${record.name}」是空图却被登记成 ${record.usage}：改成 general（不进 GAS 合同）。建议直接删除。`));
    return { id: record.id, body: { usage: 'general' } };
  }
  notes.push(note('DataGraph', id, '不是已知的旧图，原样保留；如果它不是合同图，请人工确认。'));
  return null;
}

/**
 * 跑完整迁移。records 是各实体的记录数组：{ attributes, modifierDefinitions, dataGraphs, effects, gameplayTags }。
 * 返回 { updates: { Attribute, ModifierDefinition, DataGraph, Effect }, creates: { DataGraph, GameplayTag }, log }。
 * updates 里每项是 { id, body }；body 只含要写回的字段。
 */
export function migrateLegacyGasData(records) {
  const log = [];

  // 属性：重复 id 按改名表处理，先创建的保留原 id。
  const sorted = [...records.attributes].sort((a, b) => String(a.created_date ?? a.id).localeCompare(String(b.created_date ?? b.id)));
  const firstSeen = new Map();
  const renamedOf = new Map();
  for (const record of sorted) {
    const id = record.attribute_id;
    if (!firstSeen.has(id)) { firstSeen.set(id, record); continue; }
    const renamed = DUPLICATE_RENAMES[record.id];
    if (!renamed) throw new Error(`属性 id「${id}」重复（记录 ${record.id}），改名表里没有它：请先决定哪条改名、改成什么`);
    renamedOf.set(record.id, renamed);
    log.push(note('Attribute', record.id, `和先创建的 ${id}（记录 ${firstSeen.get(id).id}，创建于 ${firstSeen.get(id).created_date}）重复：先创建的保留 id，这条按名称「${record.name}」改名为 ${renamed}。`));
  }
  const attributes = sorted.map((record) => {
    const notes = [];
    const body = migrateAttribute(record, notes);
    const renamed = renamedOf.get(record.id);
    if (renamed) body.attribute_id = renamed;
    log.push(...notes.map((item) => (renamed ? { ...item, id: `${renamed}（原 ${item.id}）` } : item)));
    return { id: record.id, body };
  });

  // 修饰器：重名的按创建顺序加后缀。
  const modifiers = [...records.modifierDefinitions].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const nameCount = new Map();
  modifiers.forEach((record) => nameCount.set(record.modifier_name, (nameCount.get(record.modifier_name) || 0) + 1));
  const nameSeen = new Map();
  const modifierDefinitions = modifiers.map((record) => {
    const notes = [];
    const ordinal = (nameSeen.get(record.modifier_name) || 0) + 1;
    nameSeen.set(record.modifier_name, ordinal);
    const suffix = nameCount.get(record.modifier_name) > 1 && ordinal > 1 ? ` (${ordinal})` : '';
    const body = migrateModifier(record, notes, { duplicateSuffix: suffix, attributeIds: attributes.map((row) => row.body.attribute_id) });
    if (suffix) notes.unshift(note('ModifierDefinition', record.id, `和另一条重名：改名为 ${body.modifier_name}。`));
    log.push(...notes);
    return { id: record.id, body };
  });

  // 数据图：重画已知的旧图，新建幅度图。
  const existingGraphIds = new Set(records.dataGraphs.map((graph) => graph.graph_id));
  const dataGraphs = records.dataGraphs.map((record) => migrateGraph(record, log)).filter(Boolean);
  const newGraphs = MAGNITUDE_GRAPHS.filter((graph) => !existingGraphIds.has(graph.graph_id)).map((graph) => contractGraph(graph));
  log.push(note('DataGraph', null, `新建 ${newGraphs.length} 张幅度图：${newGraphs.map((graph) => graph.graph_id).join('、')}。`));

  // 标签：只补表里没有的。
  const existingTags = new Set(records.gameplayTags.map((item) => item.full_path));
  const newTags = MISSING_TAGS.filter((item) => !existingTags.has(item.full_path)).map((item) => ({
    ...item, category_key: 'state', depth: 1, usage_count: 0, is_locked: false,
    required_tags: [], blocked_tags: [], attached_tags: [], removed_tags: [], aliases: [], metadata: null, validation_rules: null,
  }));
  for (const item of newTags) log.push(note('GameplayTag', item.full_path, `补建标签：修饰器的旧输入键引用了它，但标签表里没有。`));

  // 效果：旧的 modifiers[] 改成 writes[] + modifier_refs[]。
  const effects = records.effects.map((record) => {
    const notes = [];
    if (Array.isArray(record.modifiers) && record.modifiers.length === 0) notes.push('旧的空 modifiers[] 不再使用，改成 writes[] 和 modifier_refs[]。');
    else if (Array.isArray(record.modifiers) && record.modifiers.length) notes.push('旧的 modifiers[] 有内容：需要人工改成 writes[] / modifier_refs[]。');
    else notes.push('补上 writes[] 和 modifier_refs[]。');
    notes.forEach((text) => log.push(note('Effect', record.effect_id, text)));
    return { id: record.id, body: { writes: Array.isArray(record.writes) ? record.writes : [], modifier_refs: Array.isArray(record.modifier_refs) ? record.modifier_refs : [] } };
  });

  return { updates: { Attribute: attributes, ModifierDefinition: modifierDefinitions, DataGraph: dataGraphs, Effect: effects }, creates: { DataGraph: newGraphs, GameplayTag: newTags }, log };
}

// ── 命令行入口 ──────────────────────────────────────────────────────────────

const load = (dir, entity) => {
  const file = path.join(dir, `${entity}.json`);
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed.items || parsed;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [backupDir, outDir] = process.argv.slice(2);
  if (!backupDir || !outDir) {
    console.error('用法：node scripts/migrations/gas-final-shape.mjs <备份目录> <输出目录>');
    process.exit(2);
  }
  const result = migrateLegacyGasData({
    attributes: load(backupDir, 'Attribute'),
    modifierDefinitions: load(backupDir, 'ModifierDefinition'),
    dataGraphs: load(backupDir, 'DataGraph'),
    effects: load(backupDir, 'Effect'),
    gameplayTags: load(backupDir, 'GameplayTag'),
  });
  fs.mkdirSync(outDir, { recursive: true });
  for (const [entity, rows] of Object.entries(result.updates)) fs.writeFileSync(path.join(outDir, `${entity}.update.json`), JSON.stringify(rows, null, 2) + '\n');
  for (const [entity, rows] of Object.entries(result.creates)) fs.writeFileSync(path.join(outDir, `${entity}.create.json`), JSON.stringify(rows, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'migration-log.json'), JSON.stringify(result.log, null, 2) + '\n');
  const summary = Object.fromEntries(Object.entries(result.updates).map(([entity, rows]) => [`${entity} 更新`, rows.length]).concat(Object.entries(result.creates).map(([entity, rows]) => [`${entity} 新建`, rows.length])));
  console.log(JSON.stringify(summary));
}
