import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAttributeRecord, normalizeModifierRecord, modifierToContract, buildSchemaInputsFromRecords, attributeDraftToRecord,
} from './attributeRecordAdapter.js';
import { STANDARD_STAT_GRAPH_ID } from './coreGraphs.js';

const messages = (issues) => issues.map((item) => `${item.field_path}: ${item.message}`).join('\n');

test('属性记录只归一形状，不替作者补默认：旧记录缺 mode / 通道 / 公式图就让它缺着', () => {
  const legacy = normalizeAttributeRecord({ id: 'r1', attribute_id: 'attack_damage', keys: [], final_calculation_data_graph_id: 'attack_damage_calc' });
  assert.equal(legacy.mode, '');
  assert.deepEqual(legacy.channels, {});
  assert.equal(legacy.calc_graph_id, '');
  assert.equal(legacy.default_base_value, undefined);
  // 旧字段不进作者态的标准形状
  assert.equal('keys' in legacy, false);
  assert.equal('final_calculation_data_graph_id' in legacy, false);
  const modern = normalizeAttributeRecord({ attribute_id: 'Armor', mode: 'Direct', constraints: { min: 0, max: { attr: 'MaxArmor' } } });
  // { attr } 是旧简写，不悄悄改成 { attribute }：留给编译器报「上下限必须恰好是 const 或 attribute 之一」。
  assert.deepEqual(modern.constraints, { min: { const: 0 }, max: { attr: 'MaxArmor' }, clamp_graph_id: '' });
});

test('修饰器记录：最终形状，没有预览用的 stack_count / config_params；转成引擎合同的一项', () => {
  const record = normalizeModifierRecord({ modifier_name: 'Mod.A', target_attribute_id: 'Attack', channel: 'flat', eval_mode: 'Snapshot', source_kind: 'const', const_value: 5, stack_count: 3, config_params: [1] });
  assert.deepEqual(Object.keys(record).sort(), ['channel', 'config_key', 'const_value', 'description', 'eval_mode', 'id', 'is_active', 'magnitude_graph_id', 'modifier_name', 'source_kind', 'target_attribute_id']);
  assert.deepEqual(modifierToContract(record, 0, 'effects.E.modifiers'), { modifier: { attribute: 'Attack', channel: 'flat', eval: 'Snapshot', source: { const: 5 } } });
  assert.deepEqual(modifierToContract({ ...record, source_kind: 'graph', magnitude_graph_id: 'Mod.Graph.G', eval_mode: 'Live' }, 1, 'p').modifier, { attribute: 'Attack', channel: 'flat', eval: 'Live', source: { graph: 'Mod.Graph.G' } });
  assert.deepEqual(modifierToContract({ ...record, source_kind: 'configKey', config_key: 'ratio' }, 1, 'p').modifier.source, { configKey: 'ratio' });
  assert.match(modifierToContract({ ...record, eval_mode: '' }, 0, 'p').error.message, /求值时机/);
  assert.match(modifierToContract({ ...record, source_kind: 'graph', magnitude_graph_id: '' }, 0, 'p').error.message, /没有给出 magnitude_graph_id/);
  assert.match(modifierToContract({ ...record, source_kind: 'const', const_value: NaN }, 0, 'p').error.message, /没有给出 const_value/);
});

test('组装编译输入：写了一半的规则、重复规则名、重复属性 id 都报出来；通用数据图不转', () => {
  const dataGraphs = [
    { graph_id: 'General.One', usage: 'general', graph_definition: { nodes: [{ id: 'a', type: 'blackboard_get' }], connections: [] } },
    { graph_id: 'Mod.Graph.Custom', usage: 'attribute_calculation', return_type: 'number', graph_definition: JSON.stringify({
      nodes: [{ id: 'base', type: 'LoadAttrBase' }, { id: 'flat', type: 'LoadChannelSum', data: { channel: 'flat' } }, { id: 'add', type: 'AddFloat' }, { id: 'out', type: 'output_number', inputs: [{ id: 'value', type: 'number' }] }],
      connections: [{ fromNode: 'base', fromPort: 'value', toNode: 'add', toPort: 'a' }, { fromNode: 'flat', fromPort: 'value', toNode: 'add', toPort: 'b' }, { fromNode: 'add', fromPort: 'value', toNode: 'out', toPort: 'value' }],
    }) },
  ];
  const attributes = [
    { attribute_id: 'Health', mode: 'Direct', events: { rules: [{ name: 'Death', event_tag: 'Event.Unit.Died', validation_graph_id: 'LudotsCore.Graph.Validation.CrossedToZero', params: { threshold: 0 } }, { name: '', event_tag: 'X', validation_graph_id: 'LudotsCore.Graph.Validation.CrossedToZero' }] } },
    { attribute_id: 'Attack', mode: 'Computed', channels: { flat: {} }, calc_graph_id: 'Mod.Graph.Custom' },
    { attribute_id: 'Attack', mode: 'Computed', channels: { flat: {} }, calc_graph_id: STANDARD_STAT_GRAPH_ID },
  ];
  const { definitions, graphs, issues } = buildSchemaInputsFromRecords(attributes, dataGraphs);
  assert.match(messages(issues), /attributes\.Health\.events\.rules\[1\]\.name: 规则缺少 name/);
  assert.match(messages(issues), /属性 id 重复：Attack/);
  assert.equal('General.One' in graphs, false);
  assert.equal('Mod.Graph.Custom' in graphs, true);
  assert.equal('LudotsCore.Graph.Formula.StandardStat' in graphs, true);
  assert.deepEqual(definitions.Health.events.rules.Death, { conditionGraph: 'LudotsCore.Graph.Validation.CrossedToZero', eventTag: 'Event.Unit.Died', params: { threshold: 0 } });
  assert.equal(definitions.Health.channels, undefined, 'Direct 属性不带通道');
});

test('草稿写回记录：空的不写，Direct 不带通道 / 公式 / 变体', () => {
  const direct = attributeDraftToRecord({ attribute_id: 'Health', name: '生命', description: '', mode: 'Direct', default_base_value: 100, channels: {}, calc_graph_id: '', variants: {}, constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' }, clamp_graph_id: '' }, events: { on_change: 'Event.Attr.HealthChanged', rules: [] } });
  assert.deepEqual(direct, { attribute_id: 'Health', name: '生命', description: '', mode: 'Direct', default_base_value: 100, constraints: { min: { const: 0 }, max: { attribute: 'MaxHealth' } }, events: { on_change: 'Event.Attr.HealthChanged' } });
  const computed = attributeDraftToRecord({ attribute_id: 'Attack', name: '攻击', mode: 'Computed', default_base_value: NaN, channels: { flat: {} }, calc_graph_id: STANDARD_STAT_GRAPH_ID, variants: { Berserk: 'Mod.Graph.B' }, constraints: {}, events: { rules: [{ name: 'Low', event_tag: 'E', validation_graph_id: 'V', params: { ratio: 0.3 } }, { name: 'Half', event_tag: '', validation_graph_id: '' }] } });
  assert.deepEqual(computed, {
    attribute_id: 'Attack', name: '攻击', description: '', mode: 'Computed', default_base_value: 0, channels: { flat: {} }, calc_graph_id: STANDARD_STAT_GRAPH_ID, variants: { Berserk: 'Mod.Graph.B' },
    events: { rules: [{ name: 'Low', event_tag: 'E', validation_graph_id: 'V', params: { ratio: 0.3 } }, { name: 'Half', event_tag: '', validation_graph_id: '' }] },
  });
});
