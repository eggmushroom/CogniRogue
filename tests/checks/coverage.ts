/** 只清点行为测试中的机制引用，不把文案检查或浏览器脚本当成运行时覆盖率。 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { POWERS, PACK, BASICS } from '../../src/core';

const dir = 'tests/rules';
const suites = readdirSync(dir).filter(f => f.endsWith('.test.ts') && f !== 'copy.test.ts').map(file => {
  const source = readFileSync(join(dir, file), 'utf8');
  const marked = new Set(source.split('\n').flatMap(line => {
    const list = /^\s*\/\/ 机制覆盖：(.+)/.exec(line);
    return list ? list[1].split(',').map(key => key.trim()) : [];
  }));
  return { file, source, marked };
});

const mechanicKeys = new Set<string>();
for (const c of [...PACK.cards, ...BASICS]) {
  const e = c.effects;
  for (const k of Object.keys(e)) if (k !== 'attack' && k !== 'prepare') mechanicKeys.add(k);
  for (const k of Object.keys(e.attack ?? {})) mechanicKeys.add(`attack.${k}`);
  for (const k of Object.keys(e.prepare ?? {})) mechanicKeys.add(`prepare.${k}`);
  for (const a of [e.attack?.damage, e.block]) if (typeof a === 'object') mechanicKeys.add(`source.${a.from}`);
}

function report(kind: string, rows: { name: string; file?: string }[]) {
  const missing = rows.filter(row => !row.file);
  console.log(`${kind}：${rows.length - missing.length}/${rows.length} 有规则测试引用`);
  for (const row of rows) console.log(`  ${row.file ? '✓' : '✗'} ${row.name}　${row.file ?? '未找到规则测试引用'}`);
  if (missing.length) process.exitCode = 1;
}

report('增益', POWERS.map(({ id, name }) => ({
  name: `${name} ${id}`,
  file: suites.find(({ source }) => ["'", '"', '`'].some(q => source.includes(q + id + q)))?.file,
})));
report('牌效', [...mechanicKeys].sort().map(name => ({
  name, file: suites.find(({ marked }) => marked.has(name))?.file,
})));
