/** npm test [-- <suite> ...] or npm test -- stage <rule> ... */
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const node = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' });
const python = (...args) => execFileSync('uv', [
  'run', '--cache-dir', '.cache/uv', '--frozen', 'python', '-m', ...args,
], { stdio: 'inherit' });

const checks = {
  cards: 'tests/checks/cards.ts',
  coverage: 'tests/checks/coverage.ts',
  docs: 'tools/docs.ts',
  gencheck: 'tools/gen/selftest.ts',
  drawcheck: 'tests/checks/drawcheck.ts',
  masterycheck: 'tests/checks/masterycheck.ts',
  refillcheck: 'tests/checks/refillcheck.ts',
  growthcheck: 'tests/checks/growthcheck.ts',
};
const suites = {
  check() {
    node('node_modules/typescript/bin/tsc', '--noEmit');
    node('tools/deps.mjs');
    node('tools/invariants.mjs');
    node('tests/browser/smoke.mjs', '--list');
    for (const file of ['tools/dev.mjs', 'tools/run.mjs', 'tests/devcheck.mjs']) node('--check', file);
  },
  python() {
    python('unittest', 'discover', '-s', 'server', '-t', '.');
    python('unittest', 'discover', '-s', 'tests/pdf_toc');
  },
  stage(...groups) { node('tests/rules/stagecheck.mjs', ...groups); },
  jobs() {
    node(process.env.npm_execpath, 'run', 'service:build');
    python('tools.jobcheck');
  },
};

const args = process.argv.slice(2);
const defaults = ['check', 'python', ...Object.keys(checks), 'stage'];
if (args[0] === '--list') {
  console.log('npm test:', defaults.join(' '));
  console.log('npm test -- jobs');
} else if (args[0] === 'stage') {
  suites.stage(...args.slice(1));
} else {
  const names = args.length ? args : defaults;
  for (const name of names) {
    if (!Object.hasOwn(checks, name) && !Object.hasOwn(suites, name)) throw Error(`未知测试组 ${name}，运行 npm test -- --list 查看`);
  }
  const entries = Object.fromEntries(names.filter(name => Object.hasOwn(checks, name)).map(name => [name, checks[name]]));
  if (Object.keys(entries).length) {
    await build({
      entryPoints: entries, bundle: true, platform: 'node', format: 'esm',
      outdir: '.cache/checks', outExtension: { '.js': '.mjs' },
    });
  }
  for (const name of names) {
    console.log(`\n> ${name}`);
    if (Object.hasOwn(checks, name)) node(`.cache/checks/${name}.mjs`);
    else suites[name]();
  }
}
