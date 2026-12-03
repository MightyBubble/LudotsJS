#!/usr/bin/env node
/**
 * 把迁移输出套到备份上，得到「写回之后」的完整数据，用来在动手写后端之前先整包校验一遍。
 *
 * 用法：node scripts/migrations/preview-gas-data.mjs <备份目录> <迁移输出目录> <预览目录>
 */
import fs from 'node:fs';
import path from 'node:path';

const load = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
const [backupDir, migrationDir, outDir] = process.argv.slice(2);
if (!backupDir || !migrationDir || !outDir) {
  console.error('用法：node scripts/migrations/preview-gas-data.mjs <备份目录> <迁移输出目录> <预览目录>');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

for (const entity of ['Attribute', 'ModifierDefinition', 'DataGraph', 'Effect', 'GameplayTag']) {
  const parsed = load(path.join(backupDir, `${entity}.json`));
  const items = parsed ? (parsed.items || parsed) : [];
  const byId = new Map(items.map((item) => [item.id, { ...item }]));
  for (const { id, body } of load(path.join(migrationDir, `${entity}.update.json`)) || []) {
    if (!byId.has(id)) throw new Error(`${entity}：备份里没有记录 ${id}`);
    byId.set(id, { ...byId.get(id), ...body });
  }
  const created = load(path.join(migrationDir, `${entity}.create.json`)) || [];
  fs.writeFileSync(path.join(outDir, `${entity}.json`), JSON.stringify({ items: [...byId.values(), ...created.map((body, index) => ({ ...body, id: `preview-new-${entity}-${index}` }))] }, null, 2) + '\n');
  console.log(`${entity}: ${byId.size} 条更新后 + ${created.length} 条新建`);
}
