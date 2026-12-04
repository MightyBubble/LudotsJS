/**
 * 效果预设块的块级校验，逐条镜像 C# EffectTemplateLoader 对各预设块的内部规则：
 * 必填子字段、条件必填、枚举、互斥、范围、块与预设的对应。失败关闭，不做默认值、不做静默修正。
 * 编辑器保存（components/ludots/validation.js）、导出（lib/runtime/gasRuntimeExport.js）和
 * 运行时施加（lib/gas/effectRuntime.js 的 validateEffectTemplate）共用这一份，保证三处同判。
 *
 * 引用存在性只查 JS 有登记表的四类：效果（refs.effects）、动作图（refs.actionGraphs）、标签（refs.tags）、分发预设（refs.dispatchPresets，名字数组）。
 * 其余引用（关系类型、实体模板、关系类型、黑板键、指令类型、雾层、作用域、图程序编号、层）
 * JS 没有登记表，只查非空字符串形状，存在性留给引擎装载期。
 */
import { issue } from './errors.js';

const isInt = (value) => Number.isInteger(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
/** C# 的可空绑定 + RequireAbsent：键没写、null 都算「没填」；显式 false / 0 / '' 才算写了。 */
const present = (value) => value !== undefined && value !== null;
/** C# RequireAbsent 的字符串重载用 IsNullOrWhiteSpace：空串也算没填。 */
const filledText = (value) => present(value) && !(typeof value === 'string' && value.trim() === '');

export const TARGET_QUERY_KINDS = Object.freeze(['BuiltinSpatial', 'GraphProgram']);
export const SPATIAL_SHAPES = Object.freeze(['Circle', 'Cone', 'Rectangle', 'Line', 'Ring']);
export const SPATIAL_QUERY_ORIGINS = Object.freeze(['Default', 'Source']);
export const ENTITY_SLOTS = Object.freeze(['None', 'Source', 'Target', 'TargetContext']);
export const CONTEXT_SLOTS = Object.freeze(['OriginalSource', 'OriginalTarget', 'OriginalTargetContext', 'ResolvedEntity']);
export const PROJECTILE_TRAVEL_MODES = Object.freeze(['Direction', 'TrackTarget']);
export const PROJECTILE_IMPACT_POLICIES = Object.freeze(['DestroyOnFirstHit', 'ContinueOnHit']);
export const UNIT_PLACEMENT_PATTERNS = Object.freeze(['Scatter', 'Circle']);
export const UNIT_FACING_PATTERNS = Object.freeze(['PreserveTemplate', 'RadialOutward', 'TangentClockwise', 'TangentCounterClockwise']);
export const DISPLACEMENT_DIRECTION_MODES = Object.freeze(['ToTarget', 'AwayFromSource', 'TowardSource', 'Fixed']);
export const RELATION_OPERATIONS = Object.freeze(['SetParent', 'RemoveParent', 'EnsureLink', 'Attach', 'Detach']);
export const ORDER_SUBMIT_MODES = Object.freeze(['Immediate', 'Queued']);
/** C# GasEnumParser 的八个 EffectPhaseId。 */
export const EFFECT_PHASE_IDS = Object.freeze(['OnPropose', 'OnCalculate', 'OnResolve', 'OnHit', 'OnApply', 'OnPeriod', 'OnExpire', 'OnRemove']);
/** C# ProjectileState.HitHistoryCapacity。 */
export const MAX_PROJECTILE_HITS = 32;
/** C# KnowledgeAreaRevealDescriptor.MaxLayers（任务清单写 32，引擎实际是 4）。 */
export const MAX_REVEAL_LAYERS = 4;
/** C# EffectPhaseGraphBindings.MAX_STEPS：8 阶段 × Pre/Main/Post。 */
export const MAX_PHASE_GRAPH_STEPS = 24;
/** C# GasConstants.EFFECT_PHASE_LISTENER_CAPACITY。 */
export const MAX_PHASE_LISTENERS = 8;

// 块与预设的对应（PRD「Effect 配置结构详解」3.3）。目标三件套属于 Search / PeriodicSearch，revealArea 属于 RevealArea；
// 其余块一预设一块。C# 装载器只对后六个逐块检查，前四个在引擎里不绑预设，JS 按最终效果先拦（引擎侧要同步）。
const BLOCK_PRESETS = Object.freeze({
  targetQuery: ['Search', 'PeriodicSearch'],
  targetFilter: ['Search', 'PeriodicSearch'],
  targetDispatch: ['Search', 'PeriodicSearch'],
  revealArea: ['RevealArea'],
  displacement: ['Displacement'],
  relation: ['Relation'],
  progression: ['CompleteProgression'],
  projectile: ['LaunchProjectile'],
  unitCreation: ['CreateUnit'],
  submitOrderFromBlackboard: ['SubmitOrderFromBlackboard'],
});
// 预设必须带的块：上面的对应里去掉可选的 targetFilter（Search / PeriodicSearch 要同时带 targetQuery 和 targetDispatch）。
const PRESET_REQUIRED_BLOCKS = Object.freeze(
  Object.entries(BLOCK_PRESETS).filter(([block]) => block !== 'targetFilter')
    .flatMap(([block, presets]) => presets.map((preset) => [preset, block]))
    .reduce((all, [preset, block]) => { (all[preset] ||= []).push(block); return all; }, {}),
);
// 每个形状哪些尺寸必填且 > 0、哪些只需 ≥ 0（Ring 的内半径允许 0）、哪些不能填（C# CompileBuiltinSpatialQuery）。
// origin 只对圆和圆环起作用（C# TargetResolverFanOutHelper.ResolveTargets：扇形 / 直线 / 矩形以施放原点为基准），其它形状不能填。
const SPATIAL_SHAPE_RULES = Object.freeze({
  Circle: { positive: ['radius'], nonNegative: [], absent: ['innerRadius', 'halfAngle', 'halfWidth', 'halfHeight', 'rotation', 'length'] },
  Ring: { positive: ['radius'], nonNegative: ['innerRadius'], absent: ['halfAngle', 'halfWidth', 'halfHeight', 'rotation', 'length'] },
  Cone: { positive: ['radius', 'halfAngle'], nonNegative: [], absent: ['origin', 'innerRadius', 'halfWidth', 'halfHeight', 'rotation', 'length'] },
  Rectangle: { positive: ['halfWidth', 'halfHeight'], nonNegative: [], absent: ['origin', 'radius', 'innerRadius', 'halfAngle', 'length'] },
  Line: { positive: ['length', 'halfWidth'], nonNegative: [], absent: ['origin', 'radius', 'innerRadius', 'halfAngle', 'halfHeight', 'rotation'] },
});
const SPATIAL_DIMENSIONS = ['radius', 'innerRadius', 'halfAngle', 'halfWidth', 'halfHeight', 'rotation', 'length'];
/** C# StoredTargetKeysConfig 的五个黑板键。 */
const STORED_TARGET_KEYS = ['targetKindKey', 'targetPositionKey', 'targetEntityKey', 'hexQKey', 'hexRKey'];
/** C# EffectPhaseListenerContract.IsPurePhase：这两个阶段只做校验，不发事件。 */
const PURE_PHASES = ['OnPropose', 'OnCalculate'];

/**
 * 块级校验入口。template 是 camelCase 的效果模板（编辑器记录、导出记录、运行时模板同形），
 * refs 是可选的登记表 { effects, actionGraphs, tags }；不传就只查形状，引用存在性留给有登记表的路径。
 * 返回 { severity, field_path, message, fix }[]，和 validation.js 的问题对象同形。
 */
export function validateEffectTemplateBlocks(template, refs = {}) {
  const issues = [];
  if (!template || typeof template !== 'object' || Array.isArray(template)) return issues;
  const bad = (field_path, message, fix) => issues.push(issue('error', field_path, message, fix));
  const effectIds = Array.isArray(refs.effects) ? new Set(refs.effects.map((record) => record?.effect_id)) : null;
  const graphIds = Array.isArray(refs.actionGraphs) ? new Set(refs.actionGraphs.map((record) => record?.action_id)) : null;
  const tagIds = Array.isArray(refs.tags) ? new Set(refs.tags.map((record) => record?.full_path)) : null;
  const dispatchPresets = Array.isArray(refs.dispatchPresets) ? new Set(refs.dispatchPresets) : null;

  const requireString = (value, path) => {
    if (!isNonEmptyString(value)) { bad(path, `${path} 必填`, '填写非空字符串'); return false; }
    return true;
  };
  const requireInt = (value, path) => {
    if (!isInt(value)) { bad(path, `${path} 必须是整数`, '填写整数'); return false; }
    return true;
  };
  const requireBool = (value, path) => {
    if (typeof value !== 'boolean') { bad(path, `${path} 必须显式写 true 或 false`, '显式写 true 或 false'); return false; }
    return true;
  };
  const requireEnum = (value, path, options) => {
    if (!options.includes(value)) { bad(path, `${path} 只能是 ${options.join('、')}`, `选择 ${options.join(' / ')} 之一`); return false; }
    return true;
  };
  // C# RequireAbsent：写了（哪怕 null 之外的任何值）就报；字符串空串按没填算。
  const forbid = (value, path, when) => {
    if (filledText(value)) bad(path, `${path} 在${when}时不能填`, '删掉这个键');
  };
  // C# RejectOptionalFalse：这类开关只能打开，取消勾选时整个键必须省略。
  const rejectFalse = (value, path) => {
    if (value === false) bad(path, `${path}=false 必须省略（不写就是 false）`, '取消勾选（编辑器会把键删掉），或显式写 true');
  };
  // 可选的引用字段：不写或 null = 没有。写了空字符串拦下——投射物的三个效果字段引擎直接拒收，其余字段引擎当作没填；
  // 留空统一只有「不写键」一种写法。返回 true 表示有值，可以接着查存在性。
  const optionalRef = (value, path) => {
    if (!present(value)) return false;
    if (!isNonEmptyString(value)) {
      bad(path, `${path} 不要写空字符串：没有就删掉这个键`, '删掉这个键，或填一个有效的值');
      return false;
    }
    return true;
  };
  const knownEffect = (value, path) => { if (effectIds && !effectIds.has(value)) bad(path, `${path} 引用了不存在的效果「${value}」`, '选择现有的 Effect'); };
  const knownGraph = (value, path) => { if (graphIds && !graphIds.has(value)) bad(path, `${path} 引用了不存在的动作图「${value}」`, '选择现有 ActionGraph'); };
  const blockObject = (value, block) => {
    if (!present(value)) return null;
    if (typeof value !== 'object' || Array.isArray(value)) { bad(block, `${block} 必须是对象`, `写成 { … } 形状的 ${block} 块`); return null; }
    return value;
  };

  // ── C# RejectForbiddenFields：旧写法直接拦（顶层未知键不在这里管：JS 记录有编辑器自己的合法键）──
  if (present(template.period)) bad('period', '旧写法 period 已废弃', '删掉 period，把周期写进 duration.periodTicks');
  if (present(template.duration) && (typeof template.duration !== 'object' || Array.isArray(template.duration))) {
    bad('duration', 'duration 不能是标量（旧写法）', '写成 { durationTicks, periodTicks, clockId } 对象块');
  }
  if (present(template.lifecycleDeploy)) bad('lifecycleDeploy', 'lifecycleDeploy 块已废弃', '改用 configParams 的 _ep.targetEntityTemplate 加预设图组合');
  // 效果分类最多一个（C# Compile）。记录里叫 tags，导出成引擎的 categories；两条路径都从这里过。
  const categories = Array.isArray(template.categories) ? template.categories : template.tags;
  if (categories !== undefined && categories !== null) {
    if (!Array.isArray(categories)) bad('tags', '效果分类必须是字符串数组', '写成 [ 分类名 ]');
    else {
      if (categories.length > 1) bad('tags', '效果分类最多一个', '只保留一个');
      categories.forEach((item, index) => { if (!isNonEmptyString(item)) bad(`tags[${index}]`, '分类名必须是非空字符串', '填不含点号的短分类名'); });
    }
  }

  // ── 块与预设的对应（反向是「对应预设必须带这个块」）──
  const presetType = template.presetType;
  Object.entries(BLOCK_PRESETS).forEach(([block, presets]) => {
    if (present(template[block]) && !presets.includes(presetType)) {
      bad(block, `${block} 块只能用在 ${presets.join(' / ')} 预设上（当前 presetType：${presetType || '未设置'}）`, `把 presetType 改成 ${presets.join(' / ')}，或删掉 ${block} 块`);
    }
  });
  (PRESET_REQUIRED_BLOCKS[presetType] || []).forEach((block) => {
    if (!present(template[block])) bad(block, `${presetType} 预设必须带 ${block} 块`, '补上这个预设对应的块');
  });

  // ── targetQuery（C# CompileTargetQuery / CompileBuiltinSpatialQuery / ParseSpatialQueryOrigin）──
  const targetQuery = blockObject(template.targetQuery, 'targetQuery');
  if (targetQuery) {
    if (requireEnum(targetQuery.kind, 'targetQuery.kind', TARGET_QUERY_KINDS)) {
      if (targetQuery.kind === 'BuiltinSpatial') {
        forbid(targetQuery.graphProgramId, 'targetQuery.graphProgramId', 'kind=BuiltinSpatial');
        if (requireEnum(targetQuery.shape, 'targetQuery.shape', SPATIAL_SHAPES)) {
          const rules = SPATIAL_SHAPE_RULES[targetQuery.shape];
          rules.absent.forEach((field) => forbid(targetQuery[field], `targetQuery.${field}`, `shape=${targetQuery.shape}`));
          rules.positive.forEach((field) => {
            const path = `targetQuery.${field}`;
            if (requireInt(targetQuery[field], path) && targetQuery[field] <= 0) bad(path, `${path} 必须 > 0`, '填正整数');
          });
          rules.nonNegative.forEach((field) => {
            const path = `targetQuery.${field}`;
            if (requireInt(targetQuery[field], path) && targetQuery[field] < 0) bad(path, `${path} 必须 ≥ 0`, '填非负整数');
          });
          // rotation 只属于 Rectangle 且可省略（C# ?? 0），写了就必须是整数。
          if (targetQuery.shape === 'Rectangle' && present(targetQuery.rotation) && !isInt(targetQuery.rotation)) {
            bad('targetQuery.rotation', 'targetQuery.rotation 必须是整数', '填写角度整数');
          }
          if (targetQuery.shape === 'Ring' && isInt(targetQuery.innerRadius) && isInt(targetQuery.radius)
            && targetQuery.innerRadius >= targetQuery.radius) {
            bad('targetQuery.innerRadius', 'shape=Ring 时 innerRadius 必须 < radius', '把内半径调到外半径以内');
          }
        }
        if (filledText(targetQuery.origin)) requireEnum(targetQuery.origin, 'targetQuery.origin', SPATIAL_QUERY_ORIGINS);
      } else {
        ['shape', ...SPATIAL_DIMENSIONS, 'origin'].forEach((field) => forbid(targetQuery[field], `targetQuery.${field}`, 'kind=GraphProgram'));
        const path = 'targetQuery.graphProgramId';
        if (requireInt(targetQuery.graphProgramId, path) && targetQuery.graphProgramId <= 0) bad(path, 'kind=GraphProgram 时 graphProgramId 必须 > 0', '填正整数编号');
      }
    }
  }

  // ── targetFilter（C# CompileTargetFilter）：写了块，三项都必填；layerMask 是字符串数组 ──
  const targetFilter = blockObject(template.targetFilter, 'targetFilter');
  if (targetFilter) {
    requireString(targetFilter.relationFilter, 'targetFilter.relationFilter');
    requireBool(targetFilter.excludeSource, 'targetFilter.excludeSource');
    requireInt(targetFilter.maxTargets, 'targetFilter.maxTargets');
    if (Array.isArray(targetFilter.layerMask)) {
      targetFilter.layerMask.forEach((layer, index) => {
        if (!isNonEmptyString(layer)) bad(`targetFilter.layerMask[${index}]`, '层名必须是非空字符串', '填已登记的层名');
      });
    } else if (present(targetFilter.layerMask)) {
      bad('targetFilter.layerMask', 'layerMask 必须是字符串数组', '写成 ["层名"]');
    }
  }

  // ── targetDispatch（C# CompileTargetDispatch）──
  const targetDispatch = blockObject(template.targetDispatch, 'targetDispatch');
  if (targetDispatch) {
    if (optionalRef(targetDispatch.payloadEffect, 'targetDispatch.payloadEffect')) knownEffect(targetDispatch.payloadEffect, 'targetDispatch.payloadEffect');
    const hasPreset = optionalRef(targetDispatch.preset, 'targetDispatch.preset');
    if (hasPreset && dispatchPresets && !dispatchPresets.has(targetDispatch.preset)) {
      bad('targetDispatch.preset', `targetDispatch.preset 引用了不存在的分发预设「${targetDispatch.preset}」`, '从分发预设表里选一个，或改用 contextMapping 自己写映射');
    }
    const mapping = blockObject(targetDispatch.contextMapping, 'targetDispatch.contextMapping');
    if (hasPreset && mapping) {
      bad('targetDispatch.contextMapping', 'targetDispatch 的 preset 和 contextMapping 只能二选一', '删掉 contextMapping，或删掉 preset');
    }
    if (mapping) {
      ['payloadSource', 'payloadTarget', 'payloadTargetContext'].forEach((slot) => {
        requireEnum(mapping[slot], `targetDispatch.contextMapping.${slot}`, CONTEXT_SLOTS);
      });
    }
  }

  // ── projectile（C# CompileProjectile / ParseProjectileTravelMode / ParseProjectileImpactPolicy）──
  const projectile = blockObject(template.projectile, 'projectile');
  if (projectile) {
    requireEnum(projectile.travelMode, 'projectile.travelMode', PROJECTILE_TRAVEL_MODES);
    requireEnum(projectile.impactPolicy, 'projectile.impactPolicy', PROJECTILE_IMPACT_POLICIES);
    // hitEffect 必填（C# 对 hitId <= 0 直接抛），impactEffect / presentationEffect 可选但写了必须存在。
    if (!isNonEmptyString(projectile.hitEffect)) bad('projectile.hitEffect', 'projectile.hitEffect 必填（每次碰撞施加的效果）', '选择现有 Effect');
    ['impactEffect', 'presentationEffect'].forEach((key) => {
      if (optionalRef(projectile[key], `projectile.${key}`)) knownEffect(projectile[key], `projectile.${key}`);
    });
    const halfWidth = 'projectile.collisionHalfWidth';
    if (requireInt(projectile.collisionHalfWidth, halfWidth) && projectile.collisionHalfWidth <= 0) bad(halfWidth, 'projectile.collisionHalfWidth 必须 > 0', '填正整数');
    requireString(projectile.collisionRelationFilter, 'projectile.collisionRelationFilter');
    rejectFalse(projectile.collisionExcludeSource, 'projectile.collisionExcludeSource');
    const hits = 'projectile.maxHitCount';
    if (requireInt(projectile.maxHitCount, hits) && (projectile.maxHitCount <= 0 || projectile.maxHitCount > MAX_PROJECTILE_HITS)) {
      bad(hits, `projectile.maxHitCount 必须在 1..${MAX_PROJECTILE_HITS}`, `填 1 到 ${MAX_PROJECTILE_HITS} 之间的整数`);
    }
    // DestroyOnFirstHit 下投射物第一次命中就消失（C# ProjectileRuntimeSystem.TryResolveTravelHits），命中上限再大也不生效。
    if (projectile.impactPolicy === 'DestroyOnFirstHit' && isInt(projectile.maxHitCount) && projectile.maxHitCount > 1) {
      bad(hits, 'impactPolicy=DestroyOnFirstHit 时 projectile.maxHitCount 只能是 1：第一次命中投射物就消失，上限再大也不生效', '把 maxHitCount 改成 1，或把 impactPolicy 改成 ContinueOnHit');
    }
    // speed、range 必须 > 0：运行期速度或射程 ≤ 0 的投射物一出生就被销毁，这种配置没有意义。arcHeight 为 0 是直线。
    [['speed', 1, '> 0', '填正整数（厘米 / 秒）'], ['range', 1, '> 0', '填正整数（厘米）'], ['arcHeight', 0, '≥ 0', '填 0（直线）或正整数']].forEach(([field, minimum, sign, fix]) => {
      const path = `projectile.${field}`;
      if (requireInt(projectile[field], path) && projectile[field] < minimum) bad(path, `${path} 必须 ${sign}`, fix);
    });
  }

  // ── unitCreation（C# CompileUnitCreation / ParseUnitCreationPlacementPattern / ParseUnitCreationFacingPattern）──
  const unitCreation = blockObject(template.unitCreation, 'unitCreation');
  if (unitCreation) {
    const hasUnitType = isNonEmptyString(unitCreation.unitType);
    const hasTemplateId = isNonEmptyString(unitCreation.templateId);
    if (hasUnitType === hasTemplateId) bad('unitCreation', 'unitCreation 必须且只能填 unitType、templateId 之一', '二选一：删掉一个，或补上缺的那个');
    if (optionalRef(unitCreation.onSpawnEffect, 'unitCreation.onSpawnEffect')) knownEffect(unitCreation.onSpawnEffect, 'unitCreation.onSpawnEffect');
    if (requireEnum(unitCreation.placementPattern, 'unitCreation.placementPattern', UNIT_PLACEMENT_PATTERNS)) {
      if (unitCreation.placementPattern === 'Scatter') {
        ['facingPattern', 'placementRadiusCm', 'placementStartAngleDeg'].forEach((field) => forbid(unitCreation[field], `unitCreation.${field}`, 'placementPattern=Scatter'));
        // offsetRadius 可省略（C# ?? 0），写了就必须 ≥ 0。
        if (present(unitCreation.offsetRadius)) {
          const radius = 'unitCreation.offsetRadius';
          if (requireInt(unitCreation.offsetRadius, radius) && unitCreation.offsetRadius < 0) bad(radius, 'placementPattern=Scatter 时 offsetRadius 必须 ≥ 0', '填非负整数');
        }
      } else {
        forbid(unitCreation.offsetRadius, 'unitCreation.offsetRadius', 'placementPattern=Circle');
        const radius = 'unitCreation.placementRadiusCm';
        if (requireInt(unitCreation.placementRadiusCm, radius) && unitCreation.placementRadiusCm <= 0) bad(radius, 'placementPattern=Circle 时 placementRadiusCm 必须 > 0', '填正整数');
        requireInt(unitCreation.placementStartAngleDeg, 'unitCreation.placementStartAngleDeg');
      }
    }
    if (filledText(unitCreation.facingPattern)) requireEnum(unitCreation.facingPattern, 'unitCreation.facingPattern', UNIT_FACING_PATTERNS);
    rejectFalse(unitCreation.copySourcePlayerOwner, 'unitCreation.copySourcePlayerOwner');
    rejectFalse(unitCreation.linkSourceAsParent, 'unitCreation.linkSourceAsParent');
    // C# 只要求 count 是整数；生成 0 个或负数个单位是没有意义的配置，这里按 PRD 收紧到 > 0（引擎侧要同步）。
    const count = 'unitCreation.count';
    if (requireInt(unitCreation.count, count) && unitCreation.count <= 0) bad(count, 'unitCreation.count 必须 > 0', '填正整数');
  }

  // ── displacement（C# CompileDisplacement）──
  const displacement = blockObject(template.displacement, 'displacement');
  if (displacement) {
    const fixed = requireEnum(displacement.directionMode, 'displacement.directionMode', DISPLACEMENT_DIRECTION_MODES) && displacement.directionMode === 'Fixed';
    if (fixed) requireInt(displacement.fixedDirectionDeg, 'displacement.fixedDirectionDeg');
    else forbid(displacement.fixedDirectionDeg, 'displacement.fixedDirectionDeg', 'directionMode≠Fixed');
    const distance = 'displacement.totalDistanceCm';
    if (requireInt(displacement.totalDistanceCm, distance) && displacement.totalDistanceCm <= 0) bad(distance, 'displacement.totalDistanceCm 必须 > 0', '填正整数');
    const duration = 'displacement.totalDurationTicks';
    if (requireInt(displacement.totalDurationTicks, duration) && displacement.totalDurationTicks <= 0) bad(duration, 'displacement.totalDurationTicks 必须 > 0', '填正整数');
    requireBool(displacement.overrideNavigation, 'displacement.overrideNavigation');
  }

  // ── relation（C# CompileRelation / ParseRelationOperation / ParseRelationEntitySlot）──
  const relation = blockObject(template.relation, 'relation');
  if (relation) {
    const operation = requireEnum(relation.operation, 'relation.operation', RELATION_OPERATIONS) ? relation.operation : null;
    if (requireEnum(relation.subject, 'relation.subject', ENTITY_SLOTS) && relation.subject === 'None') {
      bad('relation.subject', 'relation.subject 不能是 None', '选 Source / Target / TargetContext');
    }
    if (filledText(relation.parent)) requireEnum(relation.parent, 'relation.parent', ENTITY_SLOTS);
    if (operation === 'SetParent' || operation === 'EnsureLink' || operation === 'Attach') {
      if (!filledText(relation.parent) || relation.parent === 'None') {
        bad('relation.parent', `operation=${operation} 时 relation.parent 必填且不能是 None`, '选 Source / Target / TargetContext');
      }
    }
    if (operation === 'SetParent') requireBool(relation.snapSubjectToParentPosition, 'relation.snapSubjectToParentPosition');
    // C# 对非 SetParent 时写了这个键是直接忽略（装载器里「仅 SetParent」的检查走不到）；这里按 PRD 拦下（引擎侧要同步）。
    else forbid(relation.snapSubjectToParentPosition, 'relation.snapSubjectToParentPosition', `operation=${operation || '未知'}`);
    if (operation === 'EnsureLink') requireString(relation.relationshipType, 'relation.relationshipType');
    else if (filledText(relation.relationshipType)) forbid(relation.relationshipType, 'relation.relationshipType', `operation=${operation || '未知'}`);
    // Attach / Detach 在 C# 还有必填的 localPose / detachPlacement 子块，编辑器的字段还没开放：
    // 现在选了这两个操作导出必然被引擎拒，直接拦下，不让作者保存装不进去的效果。
    if (operation === 'Attach') bad('relation', 'operation=Attach 需要 localPose 局部位姿（C# 必填），编辑器还没有这组字段', '改用 SetParent / EnsureLink，或先不要用 Attach');
    if (operation === 'Detach') bad('relation', 'operation=Detach 需要 detachPlacement 落位策略（C# 必填），编辑器还没有这组字段', '改用 RemoveParent，或先不要用 Detach');
  }

  // ── revealArea（C# CompileRevealArea + Compile 里的 lifetime 门槛）──
  const revealArea = blockObject(template.revealArea, 'revealArea');
  if (revealArea) {
    if (template.lifetime === 'Infinite') bad('revealArea', 'revealArea 只能配在 Instant / After 效果上', '把 lifetime 改成 Instant / After，或删掉 revealArea');
    if (template.lifetime === 'After' && (!isInt(template.duration?.periodTicks) || template.duration.periodTicks <= 0)) {
      bad('revealArea', 'revealArea 用 lifetime=After 时必须 duration.periodTicks > 0（每个周期刷新）', '把 duration.periodTicks 填成正整数');
    }
    const radius = 'revealArea.radius';
    if (requireInt(revealArea.radius, radius) && revealArea.radius <= 0) bad(radius, 'revealArea.radius 必须 > 0', '填正整数');
    requireString(revealArea.scope, 'revealArea.scope');
    if (!Array.isArray(revealArea.layers) || revealArea.layers.length === 0) {
      bad('revealArea.layers', 'revealArea.layers 至少要一层', '填至少一个雾层名');
    } else {
      if (revealArea.layers.length > MAX_REVEAL_LAYERS) bad('revealArea.layers', `revealArea.layers 最多 ${MAX_REVEAL_LAYERS} 层（C# KnowledgeAreaRevealDescriptor.MaxLayers）`, '减少层数');
      revealArea.layers.forEach((layer, index) => {
        if (!isNonEmptyString(layer)) bad(`revealArea.layers[${index}]`, '层名必须是非空字符串', '填已登记的雾层名');
      });
    }
    // 两个都可选（C# ?? 0），写了才查范围。
    if (present(revealArea.memoryTtlTicks)) {
      const ttl = 'revealArea.memoryTtlTicks';
      if (requireInt(revealArea.memoryTtlTicks, ttl) && revealArea.memoryTtlTicks < 0) bad(ttl, 'revealArea.memoryTtlTicks 必须 ≥ 0', '填非负整数');
    }
    if (present(revealArea.detectionStrength)) {
      const strength = 'revealArea.detectionStrength';
      if (requireInt(revealArea.detectionStrength, strength) && (revealArea.detectionStrength < 0 || revealArea.detectionStrength > 255)) {
        bad(strength, 'revealArea.detectionStrength 必须在 0..255', '填 0 到 255 之间的整数');
      }
    }
  }

  // ── submitOrderFromBlackboard（C# CompileSubmitOrderFromBlackboard / CompileStoredTargetKeys / ParseOrderSubmitMode）──
  const submitOrder = blockObject(template.submitOrderFromBlackboard, 'submitOrderFromBlackboard');
  if (submitOrder) {
    if (filledText(submitOrder.source)) requireEnum(submitOrder.source, 'submitOrderFromBlackboard.source', ENTITY_SLOTS);
    if (filledText(submitOrder.target)) requireEnum(submitOrder.target, 'submitOrderFromBlackboard.target', ENTITY_SLOTS);
    if (submitOrder.source === 'None' || submitOrder.target === 'None') {
      bad('submitOrderFromBlackboard', 'submitOrderFromBlackboard 的 source 和 target 不能是 None', '省略键（默认 Source / Target），或选别的槽');
    }
    if (!present(submitOrder.storedTarget)) bad('submitOrderFromBlackboard.storedTarget', 'submitOrderFromBlackboard.storedTarget 必填', '补上五个黑板键');
    else {
      const stored = blockObject(submitOrder.storedTarget, 'submitOrderFromBlackboard.storedTarget');
      if (stored) STORED_TARGET_KEYS.forEach((key) => requireString(stored[key], `submitOrderFromBlackboard.storedTarget.${key}`));
    }
    requireString(submitOrder.pointMoveOrderTypeKey, 'submitOrderFromBlackboard.pointMoveOrderTypeKey');
    requireString(submitOrder.entityOrderTypeKey, 'submitOrderFromBlackboard.entityOrderTypeKey');
    requireInt(submitOrder.entityOrderIntArg0, 'submitOrderFromBlackboard.entityOrderIntArg0');
    requireEnum(submitOrder.submitMode, 'submitOrderFromBlackboard.submitMode', ORDER_SUBMIT_MODES);
  }

  // ── progression（C# CompileProgressionChange + Compile 里的必填项）──
  const progression = blockObject(template.progression, 'progression');
  if (progression) {
    requireString(progression.id, 'progression.id');
    requireString(progression.scope, 'progression.scope');
    const hasLevel = present(progression.level);
    const hasDelta = present(progression.delta);
    if (hasLevel && hasDelta) bad('progression', 'progression.level 和 progression.delta 互斥', '只保留一个');
    // 都不填在 C# 里表示直接完成（ProgressionLevelChange.Complete），合法。
    const level = 'progression.level';
    if (hasLevel && requireInt(progression.level, level) && progression.level <= 0) bad(level, 'progression.level 必须 > 0', '填正整数');
    const delta = 'progression.delta';
    if (hasDelta && requireInt(progression.delta, delta) && progression.delta <= 0) bad(delta, 'progression.delta 必须 > 0', '填正整数');
  }

  // ── phaseGraphs（C# CompilePhaseGraphs；步骤上限 24 按绑定步骤数，skipMain 不占步骤）──
  const phaseGraphs = blockObject(template.phaseGraphs, 'phaseGraphs');
  if (phaseGraphs) {
    let steps = 0;
    Object.entries(phaseGraphs).forEach(([phase, config]) => {
      const path = `phaseGraphs.${phase}`;
      if (!EFFECT_PHASE_IDS.includes(phase)) bad(path, 'phaseGraphs 的键必须是 C# EffectPhaseId 八阶段之一', '使用固定八阶段');
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        bad(path, 'phaseGraphs 的值必须是对象', '写成 { pre, post, skipMain }');
        return;
      }
      // C# 的 PhaseGraphConfig 还有 main 槽，但 JS 合同（Effect.jsonc）只开放 pre / post / skipMain。
      Object.keys(config).forEach((key) => {
        if (key !== 'pre' && key !== 'post' && key !== 'skipMain') bad(`${path}.${key}`, 'phaseGraphs 的值里只能有 pre / post / skipMain', '删掉这个键');
      });
      ['pre', 'post'].forEach((slot) => {
        if (!optionalRef(config[slot], `${path}.${slot}`)) return;
        knownGraph(config[slot], `${path}.${slot}`);
        steps += 1;
      });
      if (present(config.skipMain) && typeof config.skipMain !== 'boolean') bad(`${path}.skipMain`, 'skipMain 必须是布尔', '显式写 true 或 false');
    });
    if (steps > MAX_PHASE_GRAPH_STEPS) bad('phaseGraphs', `一个效果最多 ${MAX_PHASE_GRAPH_STEPS} 个绑定步骤`, '减少 pre / post 绑定');
  }

  // ── phaseListeners（C# CompilePhaseListeners + EffectPhaseListenerContract）──
  const listeners = template.phaseListeners;
  if (Array.isArray(listeners)) {
    if (template.lifetime === 'Instant' && listeners.length) {
      bad('phaseListeners', 'Instant 效果不能带 phaseListeners：监听器要跨帧存活', '删掉 phaseListeners，或把效果改成 After / Infinite');
    }
    if (listeners.length > MAX_PHASE_LISTENERS) bad('phaseListeners', `一个效果最多 ${MAX_PHASE_LISTENERS} 个阶段监听器`, '减少 phaseListeners');
    listeners.forEach((listener, index) => {
      const path = `phaseListeners[${index}]`;
      const item = blockObject(listener, path);
      if (!item) return;
      if (!EFFECT_PHASE_IDS.includes(item.phase)) bad(`${path}.phase`, 'phase 必须是 C# EffectPhaseId 八阶段之一', '使用固定八阶段');
      if (!['Source', 'Target'].includes(item.scope)) bad(`${path}.scope`, '监听视角只能是 Source、Target', '选择 Source / Target');
      const actionOk = requireEnum(item.action, `${path}.action`, ['Graph', 'Event', 'Both']);
      const executesGraph = actionOk && (item.action === 'Graph' || item.action === 'Both');
      const publishesEvent = actionOk && (item.action === 'Event' || item.action === 'Both');
      if (executesGraph) {
        if (!isNonEmptyString(item.graphProgram)) bad(`${path}.graphProgram`, 'action 含 Graph 时必须给 graphProgram', '选择动作图');
        else knownGraph(item.graphProgram, `${path}.graphProgram`);
      } else if (filledText(item.graphProgram)) {
        forbid(item.graphProgram, `${path}.graphProgram`, 'action 不含 Graph');
      }
      if (publishesEvent) {
        if (!isNonEmptyString(item.eventTag)) bad(`${path}.eventTag`, 'action 含 Event 时必须给 eventTag', '填事件标签路径');
        else if (tagIds && !tagIds.has(item.eventTag)) bad(`${path}.eventTag`, `eventTag 引用了不存在的标签「${item.eventTag}」`, '选择现有 GameplayTag');
        if (PURE_PHASES.includes(item.phase)) bad(`${path}.action`, 'OnPropose / OnCalculate 是纯校验阶段，不能派发事件', '把事件监听换到 OnResolve 及之后的阶段');
      } else if (filledText(item.eventTag)) {
        forbid(item.eventTag, `${path}.eventTag`, 'action 不含 Event');
      }
      // listenTag 和 listenEffectId 并填时引擎按「两者都命中」处理（PhaseListenerMatcher 是 AND），装载不拒绝，这里也不拦。
      if (optionalRef(item.listenEffectId, `${path}.listenEffectId`)) knownEffect(item.listenEffectId, `${path}.listenEffectId`);
      if (present(item.priority) && !isInt(item.priority)) bad(`${path}.priority`, 'priority 必须是整数', '填写整数');
    });
  }

  return issues;
}
