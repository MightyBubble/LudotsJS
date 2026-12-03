import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeFiles, effectToCSharp, effectToLegacyModifiers } from './ludotsRuntimeExport.js';

const modifierDefinitions = [
  { modifier_name: 'Mod.MaxUp', target_attribute_id: 'MaxHealth', source_kind: 'const', const_value: 50 },
  { modifier_name: 'Mod.Ratio', target_attribute_id: 'Attack', source_kind: 'configKey', config_key: 'ratio' },
  { modifier_name: 'Mod.Live', target_attribute_id: 'MoveSpeed', source_kind: 'graph', magnitude_graph_id: 'Mod.Graph.Chill', eval_mode: 'Live' },
];
const index = new Map(modifierDefinitions.map((record) => [record.modifier_name, record]));

test('桥接到今天的引擎格式：writes 和引用的常量修饰器变成 Add / Override 的常量修改器', () => {
  const effect = {
    effect_id: 'E.Buff', lifetime: 'After', participatesInResponse: false, duration: { durationTicks: 10 },
    writes: [{ attribute: 'Health', op: 'AddCurrent', source: { const: -20 } }, { attribute: 'Health', op: 'SetCurrent', source: { const: 1 } }],
    modifier_refs: ['Mod.MaxUp'],
  };
  const bridged = effectToLegacyModifiers(effect, index);
  assert.deepEqual(bridged.errors, []);
  assert.deepEqual(bridged.warnings, []);
  assert.deepEqual(bridged.modifiers, [
    { attribute: 'Health', op: 'Add', value: -20 },
    { attribute: 'Health', op: 'Override', value: 1 },
    { attribute: 'MaxHealth', op: 'Add', value: 50 },
  ]);
  const output = effectToCSharp(effect, index);
  assert.deepEqual(output.modifiers, bridged.modifiers);
  assert.equal('writes' in output, false);
  assert.equal('modifier_refs' in output, false);
});

test('configKey 按效果声明的参数值固化并提示；图幅度和找不到的引用拦住', () => {
  const effect = {
    effect_id: 'E', lifetime: 'After', configParams: { ratio: { type: 'Float', value: 0.25 } },
    writes: [{ attribute: 'Attack', op: 'AddBase', source: { configKey: 'ratio' } }, { attribute: 'Attack', op: 'AddBase', source: { graph: 'Mod.Graph.PerStack' } }],
    modifier_refs: ['Mod.Ratio', 'Mod.Live', 'Mod.Nowhere'],
  };
  const bridged = effectToLegacyModifiers(effect, index);
  assert.deepEqual(bridged.modifiers, [
    { attribute: 'Attack', op: 'Add', value: 0.25 },
    { attribute: 'Attack', op: 'Add', value: 0.25 },
  ]);
  assert.equal(bridged.warnings.length, 2);
  assert.match(bridged.warnings[0], /configKey「ratio」.*固化成常量/);
  assert.equal(bridged.errors.length, 3);
  assert.match(bridged.errors[0], /图幅度在今天的引擎里没有对应物/);
  assert.match(bridged.errors[1], /图幅度/);
  assert.match(bridged.errors[2], /找不到修饰器定义/);

  const result = buildRuntimeFiles([effect, { ...effect, effect_id: 'E2', modifier_refs: ['Mod.Live'] }], [], modifierDefinitions);
  assert.ok(result.errors.length >= 3);
  assert.ok(result.warnings.length >= 2);
  // 旧写法的残留也拦住
  const stale = effectToLegacyModifiers({ effect_id: 'S', modifiers: [{ attribute: 'A', op: 'Add', value: 1 }] }, index);
  assert.match(stale.errors[0], /旧写法的残留/);
});
