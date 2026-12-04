import { readInstanceOverrides } from './presenterOverrides.js';
import { resolvePresenterChildren, usesInstanceChildren } from './presenterComposition.js';

const valueOf = (entry) => entry?.lane === 'Int' ? entry.intValue : entry?.lane === 'Vector' ? entry.vectorValue : entry?.floatValue;

const mergeDefinition = (definition, definitions, trail = new Set()) => {
  if (!definition?.extends || trail.has(definition.presenter_id)) return definition || {};
  const parent = definitions.get(definition.extends);
  if (!parent) return definition;
  const nextTrail = new Set(trail).add(definition.presenter_id);
  const base = mergeDefinition(parent, definitions, nextTrail);
  // 子定义里值为 null 的字段算「没填」：后端会给没填的字段补 null，不能让它盖掉父定义的值。
  const own = Object.fromEntries(Object.entries(definition).filter(([, value]) => value != null));
  return {
    ...base,
    ...own,
    behaviors: [...(base.behaviors || []), ...(definition.behaviors || [])],
    paramDefaults: [...(base.paramDefaults || []), ...(definition.paramDefaults || [])],
    rules: [...(base.rules || []), ...(definition.rules || [])],
    children: [...(base.children || []), ...(definition.children || [])],
  };
};

const buildParams = (definition, inherited, overrides = []) => {
  const params = new Map(inherited || []);
  [...(definition.paramDefaults || []), ...overrides].forEach(entry => params.set(entry.paramKey, valueOf(entry)));
  return params;
};

const matchesRule = (rule, event) => {
  if (rule.event?.kind !== event.kind || rule.event?.key !== event.key) return false;
  const condition = rule.condition?.inline;
  return !condition || condition === 'None' || (condition === 'TagGained' && event.gained) || (condition === 'TagLost' && !event.gained);
};

const instantiateNode = (definitionId, context, childConfig = {}, path = [], source = 'definition') => {
  if (path.includes(definitionId)) return { definitionId, error: 'cycle', children: [] };
  const raw = context.definitions.get(definitionId);
  if (!raw) return { definitionId, error: 'missing', children: [] };
  const definition = mergeDefinition(raw, context.definitions);
  const overrides = readInstanceOverrides(childConfig);
  const params = buildParams(definition, context.params, overrides.params);
  const instanceBehaviors = (childConfig.runtime_behaviors || []).map((behavior, index) => ({
    ...behavior,
    slot: behavior.slot || `instance_behavior_${index}`,
  }));
  const behaviors = [...(definition.behaviors || []), ...instanceBehaviors];
  const activeSlots = new Set(behaviors.filter(item => item.activeByDefault !== false).map(item => item.slot));
  const node = {
    definitionId,
    compositionSource: source,
    scopeTag: childConfig.scope_tag ?? null,
    definition,
    params,
    transform: overrides.transform,
    instanceBehaviors,
    behaviors,
    activeSlots,
    children: [],
  };
  const hasInstanceChildren = usesInstanceChildren(childConfig);
  node.children = resolvePresenterChildren(definition, childConfig).map(child => instantiateNode(child.definition_id, { ...context, params }, child, [...path, definitionId], hasInstanceChildren ? 'instance_override' : 'template'));
  return node;
};

const visit = (node, callback) => {
  callback(node);
  node.children?.forEach(child => visit(child, callback));
};

const snapshotNode = (node) => ({
  definitionId: node.definitionId,
  compositionSource: node.compositionSource,
  scopeTag: node.scopeTag,
  error: node.error,
  params: Object.fromEntries(node.params || []),
  transform: node.transform,
  instanceBehaviors: node.instanceBehaviors || [],
  behaviors: (node.behaviors || []).filter(item => node.activeSlots?.has(item.slot)),
  children: (node.children || []).map(snapshotNode),
});

export function createPresenterRuntime(presenters = []) {
  const definitions = new Map(presenters.map(item => [item.presenter_id, item]));
  return {
    instantiate(definitionId, overrides = []) {
      const root = instantiateNode(definitionId, { definitions, params: new Map() }, { overrides: { params: overrides } });
      return {
        root,
        setTag(tag, gained) {
          visit(root, node => {
            (node.definition?.rules || []).filter(rule => matchesRule(rule, { kind: 'TagEffectiveChanged', key: tag, gained })).forEach(rule => {
              const slot = rule.command?.targetBehaviorSlot;
              if (rule.command?.kind === 'ActivateBehavior') node.activeSlots.add(slot);
              if (rule.command?.kind === 'DeactivateBehavior') node.activeSlots.delete(slot);
            });
          });
          return this.snapshot();
        },
        snapshot: () => snapshotNode(root),
      };
    },
  };
}