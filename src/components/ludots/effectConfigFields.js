import { CONTEXT_SLOTS, ENTITY_SLOTS, SPATIAL_QUERY_ORIGINS } from '@/lib/gas/effectTemplateBlocks';

const select = (key, label, options) => ({ key, label, type: 'select', options });
const text = (key, label = key) => ({ key, label, type: 'text' });
const number = (key, label = key) => ({ key, label, type: 'number' });
const bool = (key, label = key) => ({ key, label, type: 'bool' });
// 引擎规则 =false must be omitted（C# RejectOptionalFalse）：取消勾选时把键从块里删掉，界面写明「不勾 = 关」。
const omitFalseBool = (key, label = key) => ({ key, label, type: 'bool', omitFalse: true, hint: '不勾 = 关：引擎要求 false 时整个键省略，取消勾选会把这个键删掉' });
const list = (key, label = key) => ({ key, label, type: 'list' });
const tag = (key, label = key) => ({ key, label, type: 'tag' });
const effect = (key, label = key) => ({ key, label, type: 'effect' });
const globalRef = (key, label, tableId) => ({ key, label, type: 'globalRef', tableId });
// 枚举型的槽位字段用下拉，选项和校验用的是同一份常量。实体槽里的 None 等于「不填」，不列进选项。
const ENTITY_SLOT_OPTIONS = ENTITY_SLOTS.filter((value) => value !== 'None');

export const EFFECT_OBJECTS = {
  expireCondition: { title: '到期条件 expireCondition', fields: [select('kind', 'kind', ['TagPresent', 'TagAbsent']), tag('tag'), select('sense', 'sense', ['Raw', 'Effective'])] },
  duration: { title: '持续时间 duration', fields: [number('durationTicks'), number('periodTicks'), globalRef('clockId', 'clockId', 'ludots_gas_clock_ids')] },
  stack: { title: '叠加 stack', fields: [number('limit'), select('policy', 'policy', ['KeepDuration', 'RefreshDuration', 'AddDuration']), select('overflowPolicy', 'overflowPolicy', ['RejectNew', 'RemoveOldest'])] },
  targetQuery: { title: '目标查询 targetQuery', fields: [select('kind', 'kind', ['BuiltinSpatial', 'GraphProgram']), select('shape', 'shape', ['Circle', 'Cone', 'Rectangle', 'Line', 'Ring']), number('radius'), number('innerRadius'), number('halfAngle'), number('halfWidth'), number('halfHeight'), number('rotation'), number('length'), select('origin', 'origin（只有圆和圆环能用）', SPATIAL_QUERY_ORIGINS), number('graphProgramId')] },
  targetFilter: { title: '目标过滤 targetFilter', fields: [text('relationFilter', 'relationFilter（All 或已登记的关系类型名）'), bool('excludeSource'), number('maxTargets'), list('layerMask')] },
  targetDispatch: { title: '目标分发 targetDispatch', fields: [globalRef('preset', 'preset', 'ludots_target_dispatch_presets'), effect('payloadEffect'), select('contextMapping.payloadSource', 'contextMapping.payloadSource', CONTEXT_SLOTS), select('contextMapping.payloadTarget', 'contextMapping.payloadTarget', CONTEXT_SLOTS), select('contextMapping.payloadTargetContext', 'contextMapping.payloadTargetContext', CONTEXT_SLOTS)] },
  projectile: { title: '投射物 projectile', fields: [number('speed', 'speed（厘米 / 秒，> 0）'), number('range', 'range（厘米，> 0）'), number('arcHeight', 'arcHeight（0 = 直线）'), effect('impactEffect'), effect('hitEffect'), effect('presentationEffect'), select('travelMode', 'travelMode', ['Direction', 'TrackTarget']), select('impactPolicy', 'impactPolicy', ['DestroyOnFirstHit', 'ContinueOnHit']), number('collisionHalfWidth'), text('collisionRelationFilter', 'collisionRelationFilter（All 或已登记的关系类型名）'), omitFalseBool('collisionExcludeSource'), number('maxHitCount')] },
  unitCreation: { title: '单位创建 unitCreation', fields: [select('placementPattern', 'placementPattern', ['Scatter', 'Circle']), select('facingPattern', 'facingPattern', ['PreserveTemplate', 'RadialOutward', 'TangentClockwise', 'TangentCounterClockwise']), text('unitType'), text('templateId'), number('count'), number('offsetRadius'), number('placementRadiusCm'), number('placementStartAngleDeg'), effect('onSpawnEffect'), omitFalseBool('copySourcePlayerOwner'), omitFalseBool('linkSourceAsParent')] },
  displacement: { title: '位移 displacement', fields: [select('directionMode', 'directionMode', ['ToTarget', 'AwayFromSource', 'TowardSource', 'Fixed']), number('fixedDirectionDeg'), number('totalDistanceCm'), number('totalDurationTicks'), bool('overrideNavigation')] },
  relation: { title: '关系 relation', fields: [select('operation', 'operation', ['SetParent', 'RemoveParent', 'EnsureLink']), select('subject', 'subject', ENTITY_SLOT_OPTIONS), select('parent', 'parent', ENTITY_SLOT_OPTIONS), bool('snapSubjectToParentPosition'), text('relationshipType')] },
  revealArea: { title: '区域揭示 revealArea', fields: [number('radius'), text('scope', 'scope（已登记的作用域名）'), list('layers'), number('memoryTtlTicks'), number('detectionStrength')] },
  submitOrderFromBlackboard: { title: '黑板订单 submitOrderFromBlackboard', fields: [select('source', 'source', ENTITY_SLOT_OPTIONS), select('target', 'target', ENTITY_SLOT_OPTIONS), text('storedTarget.targetKindKey'), text('storedTarget.targetPositionKey'), text('storedTarget.targetEntityKey'), text('storedTarget.hexQKey'), text('storedTarget.hexRKey'), text('pointMoveOrderTypeKey'), text('entityOrderTypeKey'), number('entityOrderIntArg0'), select('submitMode', 'submitMode', ['Immediate', 'Queued'])] },
  progression: { title: '成长完成 progression', fields: [text('id'), text('scope'), number('level'), number('delta')] },
};

// formula 的下拉只列引擎能求值的三个：GraphProgram 没有标签贡献图的求值器，选了保存和装载都拦。
export const GRANTED_TAG_FIELDS = [tag('tag'), select('formula', 'formula', ['Fixed', 'Linear', 'LinearPlusBase']), number('amount'), number('base'), { key: 'graphProgram', label: 'graphProgram', type: 'graph' }];
// listenTag 是被监听效果的效果分类（它的 tags），不是 GameplayTag，所以用文本框而不是标签选择器。
export const PHASE_LISTENER_BASE_FIELDS = [text('listenTag', 'listenTag（效果分类名）'), effect('listenEffectId'), select('phase', 'phase', ['OnPropose', 'OnCalculate', 'OnResolve', 'OnHit', 'OnApply', 'OnPeriod', 'OnExpire', 'OnRemove']), select('scope', 'scope', ['Source', 'Target']), select('action', 'action', ['Graph', 'Event', 'Both']), number('priority')];
export const CONFIG_PARAM_FIELDS = [select('type', 'type', ['Float', 'Int', 'EffectTemplate', 'Attribute', 'ExchangeOperation', 'EntityTemplate', 'LifecycleAttributeValueSource']), { key: 'value', label: 'value (JSON)', type: 'json' }];