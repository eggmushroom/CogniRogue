/** npm run smoke [-- <case> ...] · npm run test:browser · npm run smoke -- --list */
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { launch } from '../tests/browser/fixture.mjs';
import { journeys } from '../tests/browser/journeys.mjs';
import { regression } from '../tests/browser/regression.mjs';

const folder = new URL('../tests/browser/regression/', import.meta.url);
const cases = new Map(Object.entries(journeys));
for (const file of readdirSync(folder).filter(f => f.endsWith('.mjs')).sort()) {
  const name = file.slice(0, -4);
  if (cases.has(name)) throw Error(`重复场景：${name}`);
  const { default: run } = await import(new URL(file, folder));
  if (typeof run !== 'function') throw Error(`${file} 缺少默认场景函数`);
  cases.set(name, ctx => run(regression(ctx)));
}
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--list') {
  console.log('用户流程:', Object.keys(journeys).join(' '));
  console.log('专项回归:', [...cases.keys()].filter(n => !Object.hasOwn(journeys, n)).join(' '));
} else {
  const names = !args.length ? Object.keys(journeys) : args.length === 1 && args[0] === '--all' ? [...cases.keys()] : args;
  for (const name of names) if (!cases.has(name)) throw Error(`未知场景 ${name}，使用 npm run smoke -- --list 查看。`);
  let app;
  before(async () => { app = await launch(); });
  after(async () => { await app?.close(); });
  for (const name of names) test(name, () => app.run(name, cases.get(name)));
}
