#!/usr/bin/env node
/**
 * 按最终合同整包校验一份 GAS 数据（属性 / 修饰器 / 数据图 / 效果），和编辑器、导出器用的是同一套规则。
 *
 * 用法：node scripts/migrations/verify-gas-data.mjs <记录目录> [--json]
 * 记录目录里放 Attribute.json、ModifierDefinition.json、DataGraph.json、Effect.json、GameplayTag.json
 * （后端 list 接口的原始返回，或 { items: [...] }）。任何一条错误都以非零退出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildSchemaInputsFromRecords, normalizeAttributeRecord, normalizeModifierRecord, modifierToContract } from '../../src/lib/runtime/attributeRecordAdapter.js';
import { indexModifierDefinitions, validateContractModifier, buildGasRuntimeFiles } from '../../src/lib/runtime/gasRuntimeExport.js';
import { validateContractGraph, contractUsageOf } from '../../src/lib/runtime/gasGraphAuthoring.js';

const load = (dir, entity) => {
  const file = path.join(dir, `${entity}.json`);
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed.items || parsed;
};

const [dir, ...flags] = process.argv.slice(2);
if (!dir) {
  console.error('用法：node scripts/migrations/verify-gas-data.mjs <记录目录> [--json]');
  process.exit(2);
}

const records = {
  attributes: load(dir, 'Attribute'),
  dataGraphs: load(dir, 'DataGraph'),
  effects: load(dir, 'Effect'),
  modifierDefinitions: load(dir, 'ModifierDefinition'),
  gameplayTags: load(dir, 'GameplayTag'),
};
const issues = [];
const line = (item) => `${item.field_path}: ${item.message}${item.fix ? `（${item.fix}）` : ''}`;

// 一、属性 → 定义 + 图
const normalized = records.attributes.map(normalizeAttributeRecord).filter((attribute) => attribute.attribute_id);
const built = buildSchemaInputsFromRecords(normalized, records.dataGraphs);
issues.push(...built.issues);
const tags = records.gameplayTags.map((item) => item.full_path).filter(Boolean);
const context = { attributes: normalized, tags };

// 二、每张合同图自己要能编过
for (const record of records.dataGraphs) {
  if (!contractUsageOf(record)) continue;
  const status = validateContractGraph(record, context);
  if (!status.ok) issues.push(...status.issues.filter((item) => item.severity === 'error').map((item) => ({ ...item, field_path: `graphs.${record.graph_id ?? record.id} → ${item.field_path}` })));
}

// 三、修饰器定义：形状合法，目标属性 / 通道 / 幅度图都存在
const index = indexModifierDefinitions(records.modifierDefinitions, issues);
for (const [name, record] of index) {
  const result = modifierToContract(record, 0, `modifierDefinitions.${name}`);
  if (result.error) { issues.push({ ...result.error, field_path: `modifierDefinitions.${name}.${result.error.field_path}` }); continue; }
  const configParams = {};
  // 幅度图里读到的配置键当作已声明（键属于引用它的效果），这里只查结构。
  for (const key of configKeys(record, records.dataGraphs)) configParams[key] = { type: 'Float', value: 1 };
  if (validateContractModifier(result.modifier, `modifierDefinitions.${name}`, { definitions: built.definitions, durable: true, configParams }, issues) && record.source_kind === 'graph') {
    const graph = records.dataGraphs.find((item) => item.graph_id === record.magnitude_graph_id);
    const status = graph ? validateContractGraph(graph, context) : { ok: false, issues: [] };
    if (!status.ok) issues.push({ severity: 'error', field_path: `modifierDefinitions.${name}.magnitude_graph_id`, message: `幅度图「${record.magnitude_graph_id}」不是一张能当幅度用的图`, fix: '在数据图编辑器里修好它，或者换一张' });
  }
}

// 四、整包导出
const exported = buildGasRuntimeFiles({
  attributes: built.definitions,
  graphs: records.dataGraphs,
  effects: records.effects,
  modifierDefinitions: records.modifierDefinitions,
});
issues.push(...exported.issues);

const errors = issues.filter((item) => item.severity === 'error');
const warnings = issues.filter((item) => item.severity === 'warning');
const report = {
  counts: { attributes: normalized.length, modifierDefinitions: index.size, contractGraphs: records.dataGraphs.filter(contractUsageOf).length, effects: records.effects.length },
  errors: errors.length,
  warnings: warnings.length,
  exported: exported.blocked ? null : exported.summary,
};
if (flags.includes('--json')) console.log(JSON.stringify({ ...report, issues }, null, 2));
else {
  console.log(JSON.stringify(report));
  for (const item of [...errors, ...warnings]) console.log(`${item.severity === 'error' ? '✗' : '!'} ${line(item)}`);
  if (!errors.length) console.log('✓ 整包零错误');
}
process.exit(errors.length ? 1 : 0);

function configKeys(record, dataGraphs) {
  const graph = dataGraphs.find((item) => item.graph_id === record.magnitude_graph_id);
  let def = graph?.graph_definition;
  if (typeof def === 'string') { try { def = JSON.parse(def); } catch { def = null; } }
  return [...new Set((def?.nodes || []).filter((node) => node.type === 'LoadConfigFloat' || node.op === 'LoadConfigFloat').map((node) => node.data?.configKey ?? node.configKey).filter(Boolean))];
}
