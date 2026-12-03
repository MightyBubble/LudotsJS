/**
 * 对齐矩阵。逐个引擎配置文件登记 LudotsJS 侧的覆盖状态，是「完全对齐」这件事的进度表。
 *
 * 每一行六个状态：schema（JS 有没有对得上 C# 的实体定义）、validation（有没有照 loader 做的校验）、
 * export（能不能导出成引擎文件）、import（能不能把引擎现有文件导回来）、fixtures（有没有共享校验夹具）、
 * tooling（编辑器和模拟器是否完备）。取值：y 具备、p 部分、n 没有。
 *
 * 阶段按第一个没做到的状态算：L0 没有 schema、L1 缺校验或导出、L2 缺导入、L3 缺夹具、L4 工具未完备、done 全部具备。
 *
 * verified 为真的行是逐文件核对过引擎 loader 和 JS 代码的；其余行只按实体名做了初步对应，标为待核实。
 */
const ROW = (path, area, jsEntity, editor, schema, validation, exportable, importable, fixtures, tooling, note, verified = false) => ({
  path, area, jsEntity, editor, note, verified,
  status: { schema, validation, export: exportable, import: importable, fixtures, tooling },
});

export const STATUS_LABEL = { y: '具备', p: '部分', n: '没有' };
export const STATUS_KEYS = ['schema', 'validation', 'export', 'import', 'fixtures', 'tooling'];
export const STATUS_TITLES = { schema: '实体定义', validation: '校验', export: '导出', import: '导入', fixtures: '校验夹具', tooling: '工具' };

export const STAGES = [
  { id: 'L0', title: '未覆盖', requirement: 'JS 侧没有对应的实体定义' },
  { id: 'L1', title: '结构对齐', requirement: '字段、枚举、容量与 C# 一致，有校验，能导出' },
  { id: 'L2', title: '往返对齐', requirement: '能把引擎现有 JSON 导入 JS，无损' },
  { id: 'L3', title: '语义对齐', requirement: '共享校验夹具在两个运行时结果一致' },
  { id: 'L4', title: '工具完备', requirement: '编辑器、模拟器、校验体验达到标签和属性编辑器的水平' },
  { id: 'done', title: '已对齐', requirement: '六项全部具备' },
];

/**
 * 阶段按第一个完全缺失的能力算；只是部分具备的能力不算卡住，由行内的状态标记体现。
 * 实体定义、校验、导出都具备才算过 L1；之后依次是导入、夹具、工具。
 */
const STAGE_FOR_STATUS = { schema: 0, validation: 1, export: 1, import: 2, fixtures: 3, tooling: 4 };

export function stageOf(status) {
  let partial = -1;
  for (let i = 0; i < STATUS_KEYS.length; i++) {
    const value = status[STATUS_KEYS[i]];
    if (value === 'n') return STAGES[STAGE_FOR_STATUS[STATUS_KEYS[i]]];
    if (value !== 'y' && partial < 0) partial = STAGE_FOR_STATUS[STATUS_KEYS[i]];
  }
  return STAGES[partial < 0 ? STAGES.length - 1 : partial];
}

// 已核实的行：引擎 loader 与 JS 代码逐文件对照过。
const VERIFIED_ROWS = [
  ROW('GAS/attributes.json', 'GAS', 'Attribute（已迁移合同形状）', 'AttributeEditor + NewAttributeSimulator（bitECS）', 'y', 'y', 'y', 'y', 'y', 'y', 'Base44 实体、编辑器、bitECS 模拟器、导出/导入、11 个夹具与装载期校验均已对齐（含 name/description/defaultBaseValue）。', true),
  ROW('GAS/attribute_constraints.json', 'GAS', 'Attribute.clamp_config（旧模型）', 'ClampConfigPanel', 'p', 'n', 'p', 'y', 'y', 'p', '旧形状可导入成合同定义：clampToBase 拆成直写属性加上限属性。引擎实现后这个文件退役。', true),
  ROW('GAS/effects.json', 'GAS', 'Effect', 'EffectLibrary（ModifierDefinition 只进模拟器，未接入导出）', 'y', 'y', 'y', 'y', 'y', 'p', '对齐 C# EffectTemplateConfig[]（含 categories 等全部组件/能力块）及 writes/modifiers；bitECS 侧已实现 Instant/After/Infinite、Duration/Period、Stack、GrantedTags 与 Snapshot/Live。独立的 ModifierDefinition 记录目前只供属性计算器预览，导出器不读取它。', true),
  ROW('GAS/graphs.json', 'GAS', 'ActionGraph、DataGraph', 'UnifiedGraphEditor（Op 目录已同步 C# 171 条）', 'y', 'y', 'p', 'n', 'y', 'p', 'Formula/Validation 图有编译期校验与夹具；graphOpCatalog.js 已精确同步 C# 171 条 Op 与 GraphKind 权限矩阵。', true),
  ROW('GAS/abilities.json', 'GAS', 'Ability', 'AbilityLibrary', 'y', 'y', 'n', 'n', 'n', 'p', '校验照 AbilityExecLoader 做过；没有导出。', true),
  ROW('GAS/tag_rules.json', 'GAS', 'GameplayTag（六类规则）', 'TagEditor', 'y', 'p', 'n', 'n', 'n', 'y', '两边规则词汇一致；JS 多出 any / all 匹配模式，引擎只实现了 any。', true),
  ROW('GAS/preset_types.json', 'GAS', '（内嵌在 Effect 编辑器）', 'EffectPresetEditor', 'p', 'p', 'n', 'n', 'n', 'p', '内置 preset 的定义有，数据定义的 preset 只有部分。', true),
  ROW('GAS/action_lib.json', 'GAS', 'ActionGraph（Script 图）', 'UnifiedGraphEditor', 'p', 'n', 'n', 'n', 'n', 'p', '', true),
  ROW('GAS/func_lib.json', 'GAS', 'FunctionGraph、DataGraph', 'UnifiedGraphEditor', 'p', 'n', 'n', 'n', 'n', 'p', '', true),
  ROW('GAS/ability_form_sets.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '', true),
  ROW('GAS/attribute_bindings.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '属性到移动、相机这些 sink 的绑定，JS 没有对应实体。', true),
  ROW('GAS/clock.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '', true),
  ROW('GAS/context_groups.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '', true),
  ROW('GAS/order_types.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '', true),
  ROW('GAS/target_dispatch_presets.json', 'GAS', '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '', true),
];

// 待核实的行：只按实体名做了初步对应，没有逐字段核对。
const none = (path, area) => ROW(path, area, '（无）', null, 'n', 'n', 'n', 'n', 'n', 'n', '待核实');
const maybe = (path, area, jsEntity, editor, note) => ROW(path, area, jsEntity, editor, 'p', 'n', 'n', 'n', 'n', 'p', note);

const PROVISIONAL_ROWS = [
  ...[
    'AI/actuators.json', 'AI/atoms.json', 'AI/behavior_trees.json', 'AI/curves.json', 'AI/decision_makers.json', 'AI/decisions.json',
    'AI/goap_actions.json', 'AI/goap_goals.json', 'AI/hfsm.json', 'AI/htn_domain.json', 'AI/inputs.json', 'AI/normalizations.json',
    'AI/profiles.json', 'AI/projection.json', 'AI/stances.json', 'AI/target_filters.json', 'AI/tasks.json', 'AI/utility.json',
  ].map((path) => none(path, 'AI')),
  none('Activities/activities.json', '其他'), none('Calendar/calendars.json', '其他'), none('Calendar/world.json', '其他'),
  none('Camera/virtual_cameras.json', '其他'), none('CrowdSimulation/traversal.json', '其他'), none('Dialogue/dialogues.json', '其他'),
  none('Engine/clock.json', '其他'), maybe('Entities/templates.json', '世界', 'EntityPrototype', 'EntityPrototypeEditor', '待核实'),
  none('Enums/enums.json', '其他'), maybe('Events/custom_events.json', '规则', 'GameEvent', 'GameEventEditor', '待核实'),
  none('Exchange/operations.json', '其他'),
  none('Fields/hierarchies.json', '其他'), none('Fields/layers.json', '其他'), none('Fields/region_emissions.json', '其他'),
  maybe('GraphTables/lookup_tables.json', '数据', 'DataTable', 'DataTableEditor', '待核实'),
  maybe('Input/cast_commit_profiles.json', '输入', 'CastCommitProfile', 'CastCommitEditor', '待核实'),
  maybe('Input/cast_dispatch_profiles.json', '输入', 'CastDispatchProfile', 'CastDispatchEditor', '待核实'),
  maybe('Input/command_intent_profiles.json', '输入', 'CommandIntentProfile', 'CommandIntentEditor', '待核实'),
  maybe('Input/control_schemes.json', '输入', 'ControlScheme', 'ControlSchemeEditor', '待核实'),
  maybe('Input/input_order_mappings.json', '输入', 'InputOrderConfig', 'InputOrderEditor', '待核实'),
  maybe('Input/default_input.json', '输入', 'InputConfig', 'InputConfigEditor', '待核实'),
  maybe('Input/action_attribute_bindings.json', '输入', '（无）', null, '待核实'),
  none('Input/cast_commit_locks.json', '输入'), none('Input/filter_profiles.json', '输入'), none('Input/interaction_context_profiles.json', '输入'),
  none('Input/interaction_modes.json', '输入'), none('Input/interaction_prefs.json', '输入'),
  none('Items/definitions.json', '其他'), none('Items/layouts.json', '其他'), none('Items/shapes.json', '其他'),
  none('Narrative/cinematics.json', '其他'), none('Narrative/dialogues.json', '其他'), none('Narrative/variables.json', '其他'),
  none('Navigation/agent_profiles.json', '其他'), none('Navigation/navmesh.json', '其他'), none('Navigation/pathing.json', '其他'),
  none('Navigation/transport_nav_obstacle_sink.json', '其他'),
  maybe('Panels/panel_templates.json', '命令与控制', 'CommandPanelProfile、EntityPanelProfile', 'CommandPanelEditor', '待核实'),
  none('Physics2D/clock.json', '其他'), none('Physics2D/kinematic.json', '其他'), none('Physics2D/solver.json', '其他'),
  maybe('Presentation/animation_clips.json', '表现', 'AnimationClipAsset', 'PresentationAnimationEditor', '待核实'),
  maybe('Presentation/animation_profiles.json', '表现', 'AnimationProfileDefinition', 'PresentationAnimationEditor', '待核实'),
  maybe('Presentation/animator_controllers.json', '表现', 'AnimatorControllerDefinition', 'PresentationAnimationEditor', '待核实'),
  maybe('Presentation/host_assets.json', '表现', 'HostAssetBinding', 'PresentationHostResourceEditor', '待核实'),
  maybe('Presentation/material_assets.json', '表现', 'PresentationMaterialAsset', 'PresentationRenderAssetEditor', '待核实'),
  maybe('Presentation/mesh_assets.json', '表现', 'PresentationMeshAsset', 'PresentationRenderAssetEditor', '待核实'),
  maybe('Presentation/text_tokens.json', '表现', 'PresentationTextToken', 'PresentationTextEditor', '待核实'),
  maybe('Presentation/presenters.json', '表现', 'Performer、UIItemPresentationProfile', 'PerformerEditor', '待核实'),
  maybe('Presentation/image_assets.json', '表现', 'Asset', 'PresentationHostResourceEditor', '待核实'),
  maybe('Presentation/text_locales.json', '表现', 'UserContentTranslation', '（无）', '待核实'),
  maybe('Presentation/particle_vfx.json', '表现', 'PresentationEffectAsset', '（无）', '待核实'),
  none('Presentation/instanced_batches.json', '表现'), none('Presentation/lod_profiles.json', '表现'), none('Presentation/semantic_maps.json', '表现'),
  maybe('Progression/requirements.json', '成长', 'Requirement', 'RequirementEditor', '待核实'),
  none('Progression/progressions.json', '成长'), none('Progression/scopes.json', '成长'),
  maybe('Relationships/catalog.json', '世界', 'EntityRelation', 'EntityRelationEditor', '待核实'),
  none('Relationships/control_profiles.json', '世界'), none('Relationships/projection.json', '世界'),
  none('Rng/distributions.json', '其他'), none('Sequencer/sequences.json', '其他'),
  none('Spatial/eqs_queries.json', '其他'), none('Spatial/eqs_scenarios.json', '其他'), none('Spatial/influence_fields.json', '其他'),
  none('Story/lines.json', '其他'), none('Story/presentation_profiles.json', '其他'), none('Story/speakers.json', '其他'),
  none('Tasks/tasks.json', '其他'), none('TransportNetwork/transport_network.json', '其他'),
  maybe('UI/command_deck_profiles.json', '命令与控制', 'CommandPanelProfile', 'CommandPanelEditor', '待核实'),
  none('UI/ability_aggregation_profiles.json', '命令与控制'), none('UI/production_overview_profiles.json', '命令与控制'),
  none('Vision/fog_layers.json', '其他'),
];

export const ALIGNMENT_ROWS = [...VERIFIED_ROWS, ...PROVISIONAL_ROWS].sort((a, b) => a.path.localeCompare(b.path));

/** 各阶段的行数，以及已核实的行数。 */
export function summarizeAlignment(rows = ALIGNMENT_ROWS) {
  const byStage = Object.fromEntries(STAGES.map((stage) => [stage.id, 0]));
  let verified = 0;
  for (const row of rows) {
    byStage[stageOf(row.status).id] += 1;
    if (row.verified) verified += 1;
  }
  return { total: rows.length, verified, byStage };
}
