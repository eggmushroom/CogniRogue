/** Optional content maintenance commands. Never run them as part of a build. */
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const tools = {
  sim: 'tools/sim.ts',
  plan: 'tools/gen/plancli.ts',
  gen: 'tools/gen/main.ts',
  reviewcheck: 'tools/gen/reviewcheck.ts',
  words: 'tools/words.mjs',
  sources: 'tools/sources.mjs',
};
const [name, ...args] = process.argv.slice(2);
if (!name || name === '--list') {
  console.log('npm run tool -- <name> [args]', Object.keys(tools).join(' '));
} else {
  if (!Object.hasOwn(tools, name)) throw Error(`未知工具 ${name}，运行 npm run tool -- --list 查看`);
  let script = tools[name];
  if (script.endsWith('.ts')) {
    const outfile = `.cache/tools/${name}.mjs`;
    await build({ entryPoints: [script], bundle: true, platform: 'node', format: 'esm', outfile });
    script = outfile;
  }
  const child = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}
