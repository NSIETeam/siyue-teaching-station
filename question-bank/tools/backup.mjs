#!/usr/bin/env node
// 题库数据库备份：VACUUM INTO 生成一致性快照，并按保留天数清理旧备份。
// 用法：node tools/backup.mjs <数据目录> <备份目录> [保留天数=14]
import {existsSync, mkdirSync, readdirSync, statSync, unlinkSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const [dataDir, backupDir, keepDaysRaw] = process.argv.slice(2);
if (!dataDir || !backupDir) {
  console.error('用法：node tools/backup.mjs <数据目录> <备份目录> [保留天数=14]');
  process.exit(1);
}
const keepDays = Number.parseInt(keepDaysRaw ?? '14', 10);
const source = resolve(dataDir, 'question-bank.sqlite');
if (!existsSync(source)) {
  console.error(`找不到数据库：${source}`);
  process.exit(1);
}
mkdirSync(backupDir, {recursive: true});

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(resolve(backupDir), `question-bank-${stamp}.sqlite`);
const db = new DatabaseSync(source, {readOnly: true});
try { db.prepare('VACUUM INTO ?').run(target); }
finally { db.close(); }
console.log(`已备份：${target}（${statSync(target).size} 字节）`);

const cutoff = Date.now() - keepDays * 24 * 3600 * 1000;
let removed = 0;
for (const name of readdirSync(backupDir)) {
  if (!/^question-bank-.*\.sqlite$/.test(name) || name === `question-bank-${stamp}.sqlite`) continue;
  const file = join(resolve(backupDir), name);
  if (statSync(file).mtimeMs < cutoff) { unlinkSync(file); removed++; }
}
console.log(`已清理过期备份 ${removed} 个，保留最近 ${keepDays} 天。`);
