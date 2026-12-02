import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAPH_OP_CATALOG, GRAPH_KINDS, listOpsForGraphKind, validateGraphOpForKind } from './graphOpCatalog.js';

test('全量 Op 目录包含 C# 同步算子与 Formula 核心算子', () => {
  assert.ok(Object.keys(GRAPH_OP_CATALOG).length >= 180);
  assert.ok(GRAPH_KINDS.includes('Formula'));
  assert.ok(GRAPH_KINDS.includes('TriggerGraph'));
  assert.ok(GRAPH_OP_CATALOG.LoadChannelSum);
  assert.ok(GRAPH_OP_CATALOG.ApplyEffectTemplate);
  assert.ok(GRAPH_OP_CATALOG.ShowPanel);
});

test('按 GraphKind 过滤与越界拦截', () => {
  const formulaOps = listOpsForGraphKind('Formula').map((o) => o.op);
  assert.ok(formulaOps.includes('LoadChannelSum'));
  assert.ok(formulaOps.includes('AddFloat'));
  assert.equal(formulaOps.includes('ApplyEffectTemplate'), false);
  assert.equal(formulaOps.includes('ShowPanel'), false);

  assert.equal(validateGraphOpForKind('LoadChannelSum', 'Formula').ok, true);
  assert.equal(validateGraphOpForKind('ApplyEffectTemplate', 'Formula').ok, false);
  assert.equal(validateGraphOpForKind('ShowPanel', 'Formula').ok, false);
  assert.equal(validateGraphOpForKind('ShowPanel', 'TriggerGraph').ok, true);
  assert.equal(validateGraphOpForKind('NonExistentOp', 'Formula').ok, false);
});
