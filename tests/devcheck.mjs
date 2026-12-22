/** Start the real dev supervisor with two free ports and an isolated data directory. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const host = '127.0.0.1';
const probes = [createServer(), createServer()];
const [web, api] = await Promise.all(probes.map(async probe => {
  probe.listen(0, host);
  await once(probe, 'listening');
  return String(probe.address().port);
}));
await Promise.all(probes.map(probe => new Promise(resolve => probe.close(resolve))));
const store = mkdtempSync(join(tmpdir(), 'cog-dev-'));
const env = { ...process.env, WEB_PORT: web, API_PORT: api, COG_SOURCE_DATA: store };
const url = `http://${host}:${web}/`;
const service = `http://${host}:${api}/`;
const start = ['tools/dev.mjs'];
const app = spawn(process.execPath, start, { env, stdio: 'inherit' });
const exited = once(app, 'exit');
exited.catch(() => {});

async function ready(address) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (app.exitCode !== null || app.signalCode !== null || !app.pid) {
      const [code, signal] = await exited;
      throw Error(`Dev server exited early (${signal ?? code}).`);
    }
    const response = await fetch(address + 'api/health', { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (response?.status === 200) return response.json();
    await sleep(200);
  }
  throw Error(`Timed out waiting for ${address}`);
}

try {
  assert.equal((await ready(service)).desktop, false);
  assert.equal((await ready(url)).apiVersion, 1);
  const page = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /@vite\/client/);
  const banks = await fetch(url + 'api/banks', { signal: AbortSignal.timeout(3000) });
  assert.equal(banks.status, 200);
  assert.ok((await banks.json()).some(bank => bank.id === 'words'));

  // The API must accept same-origin writes through Vite and loopback forwards.
  function forwarded(host, origin, base = service) {
    return new Promise((done, fail) => {
      const req = request(base + (origin ? 'api/config/test' : 'api/health'), {
        method: origin ? 'POST' : 'GET', headers: { Host: host, ...(origin ? { Origin: origin } : {}) },
        signal: AbortSignal.timeout(3000),
      }, res => { res.resume(); done(res.statusCode); });
      req.on('error', fail);
      req.end(); // Missing body: expect validation, never contact a model provider.
    });
  }
  const local = 'localhost:51932';
  assert.equal(await forwarded(local), 200);
  assert.equal(await forwarded(local, `http://${local}`), 422);
  assert.equal(await forwarded(local, 'http://localhost:51933'), 403);
  assert.equal(await forwarded('example.invalid:51932'), 400);
  assert.equal(await forwarded(new URL(url).host, new URL(url).origin, url), 422);

  assert.equal(await forwarded(new URL(url).host, 'http://localhost:51933', url), 403);

  // The same directory stays locked even if a second process chooses another port.
  const duplicate = execFileSync('uv', ['run', '--locked', 'python', '-m', 'server.desktop'], {
    env: { ...env, API_PORT: '0', COG_DESKTOP: '0', PYTHONUTF8: '1' },
    encoding: 'utf8', timeout: 15000,
  });
  assert.match(duplicate, /已在运行/);

  const busy = spawn(process.execPath, start, { env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 10000 });
  let error = '';
  busy.stderr.setEncoding('utf8').on('data', chunk => { error += chunk; });
  assert.equal((await once(busy, 'close'))[0], 1);
  assert.match(error, /EADDRINUSE|EACCES/);
  console.log('Verified Vite, local API, words bank, origin checks, data lock and port conflicts.');
} finally {
  if (app.pid && app.exitCode === null && app.signalCode === null) {
    if (process.platform === 'win32') {
      const cleanup = spawn('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
      await once(cleanup, 'exit');
    } else {
      app.kill('SIGTERM');
    }
    await exited;
  }
  rmSync(store, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
