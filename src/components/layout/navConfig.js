import {
  Edit3, Zap, KeyRound, Sparkles, Layers, GitBranch, Calculator, Box, Gamepad2,
  Link as LinkIcon, Globe, Settings, Shield, CheckSquare, Table, Table2, Network, BookOpen, Wand2,
  Image as ImageIcon, Film, FolderKanban, Users, Activity, Search, ListTree, Map as MapIcon, PanelsTopLeft, Crosshair,
} from 'lucide-react';

/**
 * 顶层模块（Tab）→ 分组条目。
 * key 与 Project.enabled_modules / navigation_profile.tab_order 对应。
 */
export const NAV_GROUPS = [
  {
    key: 'project',
    label: '项目',
    items: [
      { page: 'ProjectOverview', label: '项目概览', icon: FolderKanban },
      { page: 'ProjectOverview', search: '?panel=validation', label: '校验摘要', icon: CheckSquare },
      { page: 'ProjectOverview', search: '?panel=settings', label: '项目设置', icon: Settings },
    ],
  },
  {
    key: 'participants',
    label: '世界',
    items: [
      { page: 'MapConfigEditor', label: 'Maps', icon: MapIcon },
      { page: 'LevelBlueprintEditor', label: '关卡蓝图', icon: BookOpen },
      { page: 'ParticipantEditor', label: 'Players & Teams', icon: Users },
      { page: 'EntityPrototypeEditor', label: 'Entity Prototypes', icon: Box },
      { page: 'EntityRelationEditor', label: 'Entity Relations', icon: LinkIcon },
      { page: 'EntityRelationEditor', search: '?view=static', label: 'Static Relations', icon: Network },
    ],
  },
  {
    key: 'world',
    label: '属性与标签',
    items: [
      { page: 'TagEditor', label: 'Gameplay Tags', icon: Edit3 },
      { page: 'AttributeEditor', label: 'Attributes', icon: Layers },
    ],
  },
  {
    key: 'core_data',
    label: '数据',
    items: [
      { page: 'GlobalConstantEditor', label: 'Global Constants', icon: Settings },
      { page: 'DataTableEditor', label: 'Data Tables', icon: Table },
      { page: 'StructureEditor', label: 'Structure Definitions', icon: Network },
    ],
  },
  {
    key: 'gameplay',
    label: 'Gameplay',
    items: [
      { page: 'AbilityLibrary', label: 'Abilities', icon: Wand2 },
      { page: 'AbilitySemanticProfileEditor', label: 'Ability Semantics', icon: KeyRound },
      { page: 'EffectLibrary', label: 'Effects', icon: Sparkles },
      { page: 'ModifierDefinitionEditor', label: 'Modifier Definitions', icon: GitBranch },
      { page: 'ValidatorEditor', label: 'Validators', icon: Shield },
    ],
  },
  {
    key: 'logic',
    label: '逻辑图',
    items: [
      { page: 'UnifiedGraphEditor', search: '?type=level', label: '关卡蓝图', icon: BookOpen },
      { page: 'UnifiedGraphEditor', search: '?type=action', label: 'ActionGraph', icon: Globe },
      { page: 'UnifiedGraphEditor', search: '?type=data', label: 'DataGraph', icon: Globe },
      { page: 'UnifiedGraphEditor', search: '?type=function', label: 'FunctionGraph', icon: Globe },
      { page: 'UnifiedGraphEditor', search: '?type=query', label: 'EntityQueryGraph', icon: Search },
    ],
  },
  {
    key: 'command_control',
    label: '命令与控制',
    items: [
      { page: 'InputConfigEditor', label: 'Input Config', icon: Gamepad2 },
      { page: 'ControlPlaneEditor', label: 'Control Plane', icon: Network },
      { page: 'EntityCollectionEditor', label: 'Entity Collections', icon: Search },
      { page: 'CommandPanelEditor', label: 'Command Panels', icon: ListTree },
      { page: 'EntityPanelEditor', label: 'Entity Panels', icon: Users },
      { page: 'UIScreenEditor', label: 'UI Screens', icon: PanelsTopLeft },
      { page: 'UISelectionRouteEditor', label: 'Selection Routes', icon: Crosshair },
      { page: 'CommandPanelRuntime', label: 'Panel Runtime', icon: Activity },
    ],
  },
  {
    key: 'input',
    label: '输入与订单',
    items: [
      { page: 'InputOrderEditor', label: 'Input Order Mapping', icon: ListTree },
      { page: 'CommandIntentEditor', label: 'Command Intent', icon: GitBranch },
      { page: 'CastDispatchEditor', label: 'Cast Dispatch', icon: Network },
      { page: 'ControlSchemeEditor', label: 'Control Schemes', icon: Settings },
      { page: 'CastCommitEditor', label: 'Cast Commit', icon: CheckSquare },
    ],
  },
  {
    key: 'events',
    label: '规则',
    items: [
      { page: 'GameEventEditor', label: 'Game Events', icon: Zap },
      { page: 'InteractionEffects', label: 'Interaction Effects', icon: Sparkles },
      { page: 'UnlockableCommands', label: 'Unlockable Commands', icon: KeyRound },
    ],
  },
  {
    key: 'progression',
    label: '成长',
    items: [{ page: 'RequirementEditor', label: 'Requirements', icon: CheckSquare }],
  },
  {
    key: 'presentation',
    label: '表现',
    items: [
      { page: 'PresenterEditor', label: '主体', icon: Sparkles },
      { page: 'PresentationAnimationEditor', label: '动画', icon: Film },
      { page: 'PresentationRenderAssetEditor', label: '渲染资产', icon: ImageIcon },
      { page: 'PresentationHostResourceEditor', search: '?view=bindings', label: '宿主绑定', icon: LinkIcon },
      { page: 'PresentationHostResourceEditor', search: '?view=library&type=image', searchPrefix: '?view=library', label: '源资源库', icon: ImageIcon },
      { page: 'PresentationTextEditor', label: '文本', icon: BookOpen },
      { page: 'PresentationConfigEditor', search: '?type=uiItem', label: 'UI Item Presenter', icon: PanelsTopLeft },
    ],
  },
  {
    key: 'alignment',
    label: '运行时对齐',
    items: [
      { page: 'RuntimeDivergenceEditor', label: '分叉台账', icon: GitBranch },
      { page: 'AlignmentMatrix', label: '对齐矩阵', icon: Table2 },
    ],
  },
  {
    key: 'simulation',
    label: '模拟与诊断',
    items: [
      { page: 'NewAttributeSimulator', label: 'GAS 沙盘', icon: Calculator },
      { page: 'TagSimulator', label: '标签模拟器', icon: Zap },
      { page: 'Playground', label: 'Playground', icon: Gamepad2 },
      { page: 'History', label: 'Tag History', icon: Activity },
      { page: 'DesignDoc', label: '设计文档', icon: BookOpen },
    ],
  },
];

export const ALL_MODULE_KEYS = NAV_GROUPS.map(g => g.key);

/** 按项目的 enabled_modules / navigation_profile 过滤与排序顶层模块 */
export function getVisibleNavGroups(project) {
  const configured = project?.enabled_modules?.length ? project.enabled_modules : ALL_MODULE_KEYS;
  const required = ['participants', 'alignment'];
  const enabled = [...configured, ...required.filter(key => !configured.includes(key))];
  const configuredOrder = project?.navigation_profile?.tab_order?.length
    ? project.navigation_profile.tab_order
    : enabled;
  const order = [...configuredOrder, ...required.filter(key => !configuredOrder.includes(key))];
  const labels = project?.navigation_profile?.tab_labels || {};
  return order
    .map(key => NAV_GROUPS.find(g => g.key === key))
    .filter(g => g && enabled.includes(g.key))
    .map(g => ({ ...g, label: labels[g.key] || g.label, isCustomLabel: Boolean(labels[g.key]) }));
}

export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap(g => g.items);