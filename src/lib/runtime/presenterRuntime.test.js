import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenterRuntime } from './presenterRuntime.js';

// 后端给没填的字段补 null（不是不返回这个键）。表现定义的运行时要把 null 当成「没填」。
const record = (presenter_id, extra = {}) => ({ presenter_id, label: null, description: null, extends: null, transform: null, lifecycle: null, anchor: null, visibility: null, children: null, behaviors: null, paramDefaults: null, rules: null, ...extra });
const parent = record('base', { transform: { local_position: [1, 2, 3] }, lifecycle: { durationSeconds: 0.6 }, anchor: { offset: [0, 1, 0] }, visibility: { inline: 'visible' }, label: '父', behaviors: [{ slot: 'body', kind: 'AssetBinding' }] });
const child = record('leaf', { extends: 'base', behaviors: [{ slot: 'fx', kind: 'AssetBinding' }] });

test('子定义里的 null 字段算没填，不盖掉父定义的值', () => {
  const definition = createPresenterRuntime([parent, child]).instantiate('leaf').root.definition;
  assert.deepEqual(definition.transform, { local_position: [1, 2, 3] });
  assert.deepEqual(definition.lifecycle, { durationSeconds: 0.6 });
  assert.deepEqual(definition.anchor, { offset: [0, 1, 0] });
  assert.deepEqual(definition.visibility, { inline: 'visible' });
  assert.equal(definition.label, '父');
  assert.deepEqual(definition.behaviors.map(item => item.slot), ['body', 'fx']);
});

test('子定义填了的字段照常整体替换父定义', () => {
  const override = { ...child, transform: { local_position: [9, 0, 0] }, lifecycle: { persistence: 'Scoped' } };
  const definition = createPresenterRuntime([parent, override]).instantiate('leaf').root.definition;
  assert.deepEqual(definition.transform, { local_position: [9, 0, 0] });
  assert.deepEqual(definition.lifecycle, { persistence: 'Scoped' });
  assert.deepEqual(definition.anchor, { offset: [0, 1, 0] });
});

test('各字段都是 null 的定义能实例化，子件按空处理', () => {
  const instance = createPresenterRuntime([record('solo')]).instantiate('solo');
  const snapshot = instance.snapshot();
  assert.deepEqual(snapshot.transform, { local_position: [0, 0, 0], local_rotation: [0, 0, 0], local_scale: [1, 1, 1] });
  assert.deepEqual(snapshot.children, []);
  assert.deepEqual(snapshot.behaviors, []);
  assert.deepEqual(snapshot.params, {});
});

test('子件上的 null 也当成没填：沿用模板子树，参数覆盖为空', () => {
  const definitions = [
    record('tree', { children: [{ definition_id: 'kid', children_mode: null, children: null, runtime_behaviors: null, overrides: null, scope_tag: null }] }),
    record('kid', { paramDefaults: [{ paramKey: 'hp', lane: 'Float', floatValue: 1 }] }),
  ];
  const root = createPresenterRuntime(definitions).instantiate('tree').root;
  assert.equal(root.children.length, 1);
  assert.equal(root.children[0].compositionSource, 'template');
  assert.equal(root.children[0].scopeTag, null);
  assert.deepEqual(Object.fromEntries(root.children[0].params), { hp: 1 });
});
