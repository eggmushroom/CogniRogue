/** Run the source frontend and its own local API with development data. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const env = {
  ...process.env,
  WEB_PORT: process.env.WEB_PORT ?? '5178',
  API_PORT: process.env.API_PORT ?? '7778',
  COG_DESKTOP: '0',
  COG_SOURCE_DATA: process.env.COG_SOURCE_DATA || resolve(root, '.cache', 'development'),
  COG_DEV: '1',
  PYTHONUTF8: '1',
  PYTHONUNBUFFERED: '1',
  UV_CACHE_DIR: process.env.UV_CACHE_DIR || resolve(root, '.cache', 'uv'),
};
const host = '127.0.0.1';
const windows = process.platform === 'win32';
const owned = [];
const stop = new AbortController();

for (const signal of windows ? ['SIGINT', 'SIGBREAK', 'SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => stop.abort());
}

function checkPort(name) {
  const port = Number(env[name]);
  if (!/^\d{1,5}$/.test(env[name]) || port < 1 || port > 65535) {
    throw new Error(`${name} 必须是 1–65535 之间的整数。`);
  }
  return new Promise((done, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen({ host, port, exclusive: true }, () => probe.close(done));
  }).catch((error) => {
    throw new Error(`${name}=${port} 无法使用（${error.code}）。请为开发模式指定空闲端口。`);
  });
}

function track(child) {
  function exited(error) {
    if (stop.signal.aborted) return;
    console.error(error);
    process.exitCode = 1;
    stop.abort();
  }
  owned.push(child);
  child.once('exit', (code, signal) => exited(`开发进程退出（${signal ?? code}）。`));
  child.once('error', (error) => exited(error.message));
}

function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function closeTree(child) {
  if (!child.pid) return;
  if (windows) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exitCode = await new Promise((done, reject) => {
      const kill = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      kill.once('error', reject);
      kill.once('exit', done);
    });
    if (exitCode !== 0 && child.exitCode === null && child.signalCode === null) {
      throw new Error(`无法结束开发进程树 ${child.pid}（taskkill ${exitCode}）。`);
    }
    return;
  }
  if (!signalGroup(child.pid, 'SIGTERM')) return;
  for (let attempts = 0; attempts < 40; attempts++) {
    if (!signalGroup(child.pid, 0)) return;
    await sleep(50);
  }
  signalGroup(child.pid, 'SIGKILL');
}

try {
  if (Number(env.WEB_PORT) === Number(env.API_PORT)) throw new Error('WEB_PORT 和 API_PORT 必须使用不同端口。');
  await Promise.all([checkPort('WEB_PORT'), checkPort('API_PORT')]);
  if (!stop.signal.aborted) {
    const stopping = new Promise((done) => stop.signal.addEventListener('abort', done, { once: true }));
    const options = { cwd: root, env, stdio: 'inherit', detached: !windows, windowsHide: true };
    track(spawn('uv', ['run', '--locked', 'python', '-m', 'server.desktop'], options));
    track(spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--host', host], options));
    console.log('CogniRogue 开发模式（服务启动中）');
    console.log(`  游戏  http://${host}:${env.WEB_PORT}/`);
    console.log(`  API   http://${host}:${env.API_PORT}/`);
    await stopping;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  stop.abort();
  for (const result of await Promise.allSettled(owned.map(closeTree))) {
    if (result.status === 'rejected') {
      console.error(result.reason.message);
      process.exitCode = 1;
    }
  }
}
