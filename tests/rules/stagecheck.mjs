/** npm test -- stage [<group> ...] · 每组单独加载 core，隔离题库、存档、调度器和整局状态。 */
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { build } from 'esbuild';

const groups = readdirSync('tests/rules').filter(f => f.endsWith('.test.ts')).map(f => f.slice(0, -8)).sort();
const args = process.argv.slice(2);
if (!groups.length) throw Error('没有找到规则测试');
if (args.length === 1 && args[0] === '--list') {
  console.log(groups.join(' '));
} else {
  const names = args.length ? args : groups;
  for (const name of names) if (!groups.includes(name)) throw Error(`未知规则组 ${name}，可选：${groups.join(' ')}`);
  await build({
    entryPoints: [...new Set(names)].map(name => `tests/rules/${name}.test.ts`),
    bundle: true, platform: 'node', format: 'esm', sourcemap: true,
    outdir: '.cache/rules', outExtension: { '.js': '.mjs' },
  });
  const run = promisify(execFile);
  for (const name of names) test(name, async () => {
    await run(process.execPath, ['--enable-source-maps', `.cache/rules/${name}.test.mjs`]);
  });
}
