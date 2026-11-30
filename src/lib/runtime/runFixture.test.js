import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAllFixtures, runFixture, FIXTURE_NAMES } from './runFixture.js';

const fixtures = await loadAllFixtures();

test('夹具全部登记、名字唯一、与文件名一致', () => {
  assert.equal(fixtures.length, FIXTURE_NAMES.length);
  assert.equal(new Set(fixtures.map((f) => f.name)).size, fixtures.length);
  for (const fixture of fixtures) {
    assert.ok(fixture.title, `${fixture.name} 缺少 title`);
    assert.ok(fixture.expectCompileError || (Array.isArray(fixture.steps) && fixture.steps.length > 0), `${fixture.name} 既没有步骤也没有期望的装载错误`);
  }
});

for (const fixture of fixtures) {
  test(`夹具 ${fixture.name}：${fixture.title}`, () => {
    const result = runFixture(fixture);
    assert.ok(result.ok, result.error ? `${result.error.message}\n${result.error.stack}` : '');
  });
}

test('运行器能发现错误：改坏一个期望值就报出步骤、期望和实际值', () => {
  const broken = JSON.parse(JSON.stringify(fixtures.find((f) => f.name === 'stat_buff_flat')));
  broken.steps.find((s) => s.op === 'expect' && s.current === 198).current = 199;
  const result = runFixture(broken);
  assert.equal(result.ok, false);
  assert.equal(result.error.name, 'FixtureFailure');
  assert.match(result.error.message, /第 7 步（expect）失败：属性 AttackPower 期望 199，实际 198/);
});

test('运行器能发现事件条数不对', () => {
  const broken = JSON.parse(JSON.stringify(fixtures.find((f) => f.name === 'threshold_edge_once')));
  broken.steps.find((s) => s.op === 'expectEvents').events = [];
  const result = runFixture(broken);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /期望 0 条事件，实际 1 条/);
});

test('运行器能发现期望失败却成功了的操作', () => {
  const broken = JSON.parse(JSON.stringify(fixtures.find((f) => f.name === 'stat_buff_flat')));
  broken.steps[broken.steps.length - 2].value = 5;
  const write = broken.steps[broken.steps.length - 2];
  broken.steps[broken.steps.length - 3] = { op: 'expectError', code: 'GAS.ATTR.ERR.Nope' };
  assert.equal(write.op, 'write');
  const result = runFixture(broken);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /期望错误码 GAS\.ATTR\.ERR\.Nope，实际 GAS\.ATTR\.ERR\.WriteCurrentOnComputed/);
});
