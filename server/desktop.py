"""Single owner for the local API, game window and per-user data directory."""

import argparse
import asyncio
import errno
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from urllib.request import ProxyHandler, build_opener

HOST = '127.0.0.1'
ROOT = Path(__file__).resolve().parents[1]


def claim(guard) -> bool:
    # Keep the file open for the entire lifetime, including worker shutdown.
    # The OS releases this lock on a crash; a stale file is not a live instance.
    try:
        if os.name == 'nt':
            import msvcrt
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as exc:
        if exc.errno not in (errno.EACCES, errno.EAGAIN):
            raise
        return False
    return True


def browser() -> str:
    if override := os.environ.get('COG_BROWSER'):
        candidates = [override]
    elif sys.platform == 'win32':
        candidates = [str(Path(base) / vendor / 'Application' / exe)
                      for vendor, exe in [('Microsoft/Edge', 'msedge.exe'), ('Google/Chrome', 'chrome.exe')]
                      for name in ('PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA')
                      if (base := os.environ.get(name))]
    elif sys.platform == 'darwin':
        candidates = [str(base / f'{name}.app/Contents/MacOS' / name)
                      for name in ('Google Chrome', 'Microsoft Edge', 'Chromium')
                      for base in (Path('/Applications'), Path.home() / 'Applications')]
    else:
        candidates = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
    for candidate in candidates:
        if path := shutil.which(candidate):
            return path
    raise RuntimeError('未找到 Chrome、Edge 或 Chromium。请设置 COG_BROWSER 为可执行文件路径，或用 --no-browser 手动打开。')


def verify(url: str) -> None:
    client = build_opener(ProxyHandler({}))
    with client.open(url + '/api/health', timeout=5) as response:
        if json.load(response).get('apiVersion') != 1:
            raise RuntimeError('本地服务版本不匹配。')
    with client.open(url + '/api/banks', timeout=5) as response:
        if not any(row.get('id') == 'words' for row in json.load(response)):
            raise RuntimeError('缺少内置英语题库。')


def serve(data: Path, listener: socket.socket, executable: str | None, embedded: bool = False) -> None:
    import uvicorn
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    from starlette.responses import PlainTextResponse
    from server.app import app
    from server.runtime import DESKTOP

    port = listener.getsockname()[1]
    url = f'http://{HOST}:{port}'
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[HOST, 'localhost'])

    @app.middleware('http')
    async def same_origin(request, call_next):
        if request.url.path.startswith('/api/') and request.method not in {'GET', 'HEAD', 'OPTIONS'}:
            origin = request.headers.get('origin')
            # A loopback tunnel can expose a different port. Match the browser's
            # authority exactly; TrustedHostMiddleware still restricts the host.
            expected_origin = 'http://' + request.headers.get('host', '')
            if (origin is not None and origin != expected_origin) or request.headers.get('sec-fetch-site') == 'cross-site':
                return PlainTextResponse('Only the local game may modify data.', status_code=403)
        return await call_next(request)

    class GameServer(uvicorn.Server):
        window = None
        failure = None

        async def main_loop(self):
            # The socket is listening and the ASGI lifespan has started. A failed
            # readiness check or spawn still goes through the normal ASGI shutdown.
            try:
                await asyncio.to_thread(verify, url)
                if self.should_exit:
                    return
                if executable:
                    self.window = subprocess.Popen([
                        executable, f'--user-data-dir={data / "window"}', '--no-first-run',
                        *(['--ozone-platform=wayland'] if sys.platform == 'linux' and
                          os.environ.get('WAYLAND_DISPLAY') and not os.environ.get('DISPLAY') else []),
                        '--no-default-browser-check', '--disable-background-mode',
                        '--disable-session-crashed-bubble', f'--app={url}/',
                    ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
                print(f'CogniRogue: {url}/  ' + ('(关闭游戏窗口退出)' if executable else '(Ctrl+C to stop)'), flush=True)
            except Exception as exc:
                self.failure = exc
                return
            await super().main_loop()

        async def on_tick(self, counter):
            if self.window and (code := self.window.poll()) is not None:
                if code:
                    self.failure = RuntimeError(f'游戏窗口异常退出（{code}），可用 --no-browser 手动打开。')
                return True
            return await super().on_tick(counter)

    config = uvicorn.Config(app, host=HOST, port=port, workers=1, access_log=False, proxy_headers=False,
                            lifespan='on', ws='none', **({'log_config': None} if DESKTOP else {}))
    server = GameServer(config)
    if embedded:
        import threading
        import time
        import webview

        failures = []

        def run_server():
            try:
                server.run(sockets=[listener])
            except BaseException as exc:
                failures.append(exc)

        worker = threading.Thread(target=run_server, name='CogniRogue API', daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 15
            while not server.started and worker.is_alive() and time.monotonic() < deadline:
                time.sleep(0.05)
            if not server.started:
                raise RuntimeError('本地服务未能启动。')
            verify(url)
            webview.create_window('CogniRogue', url + '/', width=1280, height=800, min_size=(960, 600))
            print(f'CogniRogue: {url}/  (关闭游戏窗口退出)', flush=True)
            webview.start(private_mode=False, storage_path=str(data / 'webview'), debug=False)
        finally:
            server.should_exit = True
            worker.join(timeout=10)
            if worker.is_alive():
                server.force_exit = True
                worker.join(timeout=5)
            if worker.is_alive():
                raise RuntimeError('本地服务未能在关闭窗口后退出。')
        if failures:
            raise RuntimeError(f'本地服务异常退出：{failures[0]}') from failures[0]
        if not server.started:
            raise RuntimeError('本地服务未能启动。')
        return
    try:
        server.run(sockets=[listener])
    finally:
        if server.window and server.window.poll() is None:
            server.window.terminate()
            try:
                server.window.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.window.kill()
                server.window.wait()
    if server.failure:
        raise server.failure
    if not server.started:
        raise RuntimeError('本地服务未能启动。')


def run(data: Path, port: int, no_browser: bool, check_only: bool = False, embedded: bool = False) -> int:
    data.mkdir(parents=True, exist_ok=True)
    with (data / 'instance.lock').open('a+b') as guard:
        if not claim(guard):
            print('CogniRogue 已在运行或正在启动，请使用原有窗口。', flush=True)
            return 0
        if check_only:
            return 1
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            if os.name == 'nt':
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                listener.bind((HOST, port))
            except OSError as exc:
                raise RuntimeError(f'无法使用本机端口 {port}：{exc}') from exc
            serve(data, listener, None if no_browser or embedded else browser(), embedded)
    return 0


if __name__ == '__main__':
    # The source launcher reads UTF-8 even when Windows redirects output to a pipe.
    for stream in (sys.stdout, sys.stderr):
        if stream is not None:
            stream.reconfigure(encoding='utf-8', errors='backslashreplace')
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, required=True)
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--check-running', action='store_true')
    args = parser.parse_args()
    data = Path(os.environ.get('COG_SOURCE_DATA') or ROOT / 'data/service').resolve()
    try:
        sys.exit(run(data, args.port, args.no_browser, args.check_running))
    except KeyboardInterrupt:
        pass
    except Exception as error:
        sys.exit(f'CogniRogue: {error}')
