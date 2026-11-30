import test from 'node:test';
import assert from 'node:assert/strict';
import { ALIGNMENT_ROWS, STATUS_KEYS, stageOf, summarizeAlignment } from './alignmentMatrix.js';

// 引擎 src/Core 下各个 loader 读取的配置文件，2026-11-30 扫描所得，共 107 种。矩阵必须逐个覆盖，少一行这里就会红。
const ENGINE_CONFIG_PATHS = `AI/actuators.json AI/atoms.json AI/behavior_trees.json AI/curves.json AI/decision_makers.json AI/decisions.json AI/goap_actions.json AI/goap_goals.json AI/hfsm.json AI/htn_domain.json AI/inputs.json AI/normalizations.json AI/profiles.json AI/projection.json AI/stances.json AI/target_filters.json AI/tasks.json AI/utility.json Activities/activities.json Calendar/calendars.json Calendar/world.json Camera/virtual_cameras.json CrowdSimulation/traversal.json Dialogue/dialogues.json Engine/clock.json Entities/templates.json Enums/enums.json Events/custom_events.json Exchange/operations.json Fields/hierarchies.json Fields/layers.json Fields/region_emissions.json GAS/abilities.json GAS/ability_form_sets.json GAS/action_lib.json GAS/attribute_bindings.json GAS/attribute_constraints.json GAS/clock.json GAS/context_groups.json GAS/effects.json GAS/func_lib.json GAS/graphs.json GAS/order_types.json GAS/preset_types.json GAS/tag_rules.json GAS/target_dispatch_presets.json GraphTables/lookup_tables.json Input/action_attribute_bindings.json Input/cast_commit_locks.json Input/cast_commit_profiles.json Input/cast_dispatch_profiles.json Input/command_intent_profiles.json Input/control_schemes.json Input/default_input.json Input/filter_profiles.json Input/input_order_mappings.json Input/interaction_context_profiles.json Input/interaction_modes.json Input/interaction_prefs.json Items/definitions.json Items/layouts.json Items/shapes.json Narrative/cinematics.json Narrative/dialogues.json Narrative/variables.json Navigation/agent_profiles.json Navigation/navmesh.json Navigation/pathing.json Navigation/transport_nav_obstacle_sink.json Panels/panel_templates.json Physics2D/clock.json Physics2D/kinematic.json Physics2D/solver.json Presentation/animation_clips.json Presentation/animation_profiles.json Presentation/animator_controllers.json Presentation/host_assets.json Presentation/image_assets.json Presentation/instanced_batches.json Presentation/lod_profiles.json Presentation/material_assets.json Presentation/mesh_assets.json Presentation/particle_vfx.json Presentation/presenters.json Presentation/semantic_maps.json Presentation/text_locales.json Presentation/text_tokens.json Progression/progressions.json Progression/requirements.json Progression/scopes.json Relationships/catalog.json Relationships/control_profiles.json Relationships/projection.json Rng/distributions.json Sequencer/sequences.json Spatial/eqs_queries.json Spatial/eqs_scenarios.json Spatial/influence_fields.json Story/lines.json Story/presentation_profiles.json Story/speakers.json Tasks/tasks.json TransportNetwork/transport_network.json UI/ability_aggregation_profiles.json UI/command_deck_profiles.json UI/production_overview_profiles.json Vision/fog_layers.json`.split(' ');

// 合同新增、引擎侧尚未实现的文件。
const CONTRACT_PATHS = ['GAS/attributes.json'];

test('矩阵覆盖引擎的全部配置文件，外加合同新增的文件', () => {
  assert.equal(ENGINE_CONFIG_PATHS.length, 107);
  assert.deepEqual(ALIGNMENT_ROWS.map((row) => row.path), [...ENGINE_CONFIG_PATHS, ...CONTRACT_PATHS].sort((a, b) => a.localeCompare(b)));
});

test('每一行六个状态都取合法值', () => {
  for (const row of ALIGNMENT_ROWS) {
    for (const key of STATUS_KEYS) {
      assert.ok(['y', 'p', 'n'].includes(row.status[key]), `${row.path}.${key} 取值非法：${row.status[key]}`);
    }
    if (row.status.schema === 'n') assert.equal(row.verified || row.note === '待核实' || row.note === '', true, `${row.path} 没有说明`);
  }
});

test('阶段按第一个完全缺失的能力算，部分具备不算卡住', () => {
  const all = { schema: 'y', validation: 'y', export: 'y', import: 'y', fixtures: 'y', tooling: 'y' };
  assert.equal(stageOf(all).id, 'done');
  const stageForKey = { schema: 'L0', validation: 'L1', export: 'L1', import: 'L2', fixtures: 'L3', tooling: 'L4' };
  for (const [key, stage] of Object.entries(stageForKey)) {
    assert.equal(stageOf({ ...all, [key]: 'n' }).id, stage, key);
    assert.equal(stageOf({ ...all, [key]: 'p' }).id, stage, key);
  }
  // 实体定义只是部分具备，但后面只缺工具：按工具算。
  assert.equal(stageOf({ ...all, schema: 'p', tooling: 'n' }).id, 'L4');
  // 全部具备只是有些部分：停在最靠前的部分上。
  assert.equal(stageOf({ ...all, schema: 'p', import: 'p' }).id, 'L0');
});

test('汇总数字自洽', () => {
  const summary = summarizeAlignment();
  assert.equal(summary.total, ALIGNMENT_ROWS.length);
  assert.equal(Object.values(summary.byStage).reduce((a, b) => a + b, 0), summary.total);
  assert.ok(summary.verified >= 14);
});
