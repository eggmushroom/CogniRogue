/** One local browser and Vite instance; no player data or model credentials shared between cases. */
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as reservePort } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

export async function launch() {
  const executablePath = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find(p => p && existsSync(p));
  if (!executablePath) throw Error('找不到本机 Chrome / Edge，请设置 CHROME_PATH。');
  const python = execFileSync('uv', ['run', '--cache-dir', '.cache/uv', '--frozen', 'python', '-c',
    'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
  const probe = reservePort().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  const api = `http://127.0.0.1:${port}`;
  const web = await createServer({ configFile: false, logLevel: 'error', server: {
    host: '127.0.0.1', port: 0, watch: null, hmr: false, proxy: { '/api': api },
  } });
  let browser;
  try {
    await web.listen();
    await new Promise(resolve => probe.close(resolve));
    browser = await chromium.launch({ executablePath, args: ['--no-proxy-server', '--disable-gpu'] });
  } catch (err) {
    if (probe.listening) probe.close();
    await web.close();
    throw err;
  }
  const url = `http://127.0.0.1:${web.httpServer.address().port}/`;
  return {
    close: () => Promise.all([browser.close(), web.close()]),
    async run(name, scenario) {
      const dir = await mkdtemp(join(tmpdir(), 'cogr-ui-'));
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GEN_|COG_)/i.test(k)));
      const service = spawn(python, ['-m', 'uvicorn', 'server.app:app', '--host', '127.0.0.1',
        '--port', String(port), '--log-level', 'warning'], {
        env: { ...env, COG_SOURCE_DATA: dir, COG_DEV: '1', NO_PROXY: '127.0.0.1,localhost' }, stdio: 'inherit',
      });
      const exited = once(service, 'exit');
      let page;
      const errors = [];
      try {
        const deadline = Date.now() + 20000;
        while (true) {
          if (service.exitCode !== null || Date.now() > deadline) throw Error('测试 API 启动失败');
          const health = await fetch(api + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null);
          if (health?.ok && (await health.json()).apiVersion === 1) break;
          await sleep(100);
        }
        if (!(await (await fetch(api + '/api/banks')).json()).some(b => b.id === 'words')) throw Error('缺少内置题库');
        page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
        page.on('pageerror', error => errors.push(error));
        page.on('console', msg => {
          if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:')) errors.push(Error(msg.text()));
        });
        page.setDefaultTimeout(15000);
        const cdp = await page.context().newCDPSession(page);
        const send = (method, params = {}) => cdp.send(method, params);
        if (+process.env.SMOKE_CPU > 0) await send('Emulation.setCPUThrottlingRate', { rate: +process.env.SMOKE_CPU });
        await scenario({ page, url, send, python, dir });
        if (errors.length) throw errors[0];
      } catch (error) {
        const path = `output/browser/${name}.png`;
        await page?.screenshot({ path, timeout: 4000 }).then(() => console.error(`失败截图：${path}`)).catch(() => {});
        throw error;
      } finally {
        await page?.close().catch(() => {});
        service.kill();
        await exited;
        await rm(dir, { force: true, recursive: true, maxRetries: 3 });
      }
    },
  };
}
