"""Serve the local API with one owner per data directory."""

import asyncio
import errno
import json
import os
from pathlib import Path
import socket
import sys
from urllib.request import ProxyHandler, build_opener

HOST = '127.0.0.1'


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


def verify(url: str) -> None:
    client = build_opener(ProxyHandler({}))
    with client.open(url + '/api/health', timeout=5) as response:
        if json.load(response).get('apiVersion') != 1:
            raise RuntimeError('本地服务版本不匹配。')
    with client.open(url + '/api/banks', timeout=5) as response:
        if not any(row.get('id') == 'words' for row in json.load(response)):
            raise RuntimeError('缺少内置英语题库。')


def serve(listener: socket.socket) -> None:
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
        failure = None

        async def main_loop(self):
            # The socket is listening and the ASGI lifespan has started. A failed
            # readiness check still goes through the normal ASGI shutdown.
            try:
                await asyncio.to_thread(verify, url)
                if self.should_exit:
                    return
                if DESKTOP:
                    print(f'CogniRogue: {url}/  (Ctrl+C to stop)', flush=True)
                else:
                    print(f"CogniRogue: http://{HOST}:{os.environ['WEB_PORT']}/", flush=True)
            except Exception as exc:
                self.failure = exc
                return
            if DESKTOP and os.environ.get("COG_WINDOW_PIPE") == "1":
                # The launcher owns the pipe. EOF also covers a crashed GUI.
                import threading

                def watch_window():
                    sys.stdin.buffer.read(1)
                    self.should_exit = True

                threading.Thread(target=watch_window, daemon=True).start()
            await super().main_loop()

    config = uvicorn.Config(app, host=HOST, port=port, workers=1, access_log=False, proxy_headers=False,
                            lifespan='on', ws='none', **({'log_config': None} if DESKTOP else {}))
    server = GameServer(config)
    server.run(sockets=[listener])
    if server.failure:
        raise server.failure
    if not server.started:
        raise RuntimeError('本地服务未能启动。')


def run(data: Path, port: int) -> int:
    data.mkdir(parents=True, exist_ok=True)
    with (data / 'instance.lock').open('a+b') as guard:
        if not claim(guard):
            print('CogniRogue 已在运行或正在启动，请使用原有窗口。', flush=True)
            return 0
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            if os.name == 'nt':
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                listener.bind((HOST, port))
            except OSError as exc:
                raise RuntimeError(f'本机端口 {port} 不可用，请先关闭已启动的游戏服务或检查端口占用。{exc}') from exc
            serve(listener)
    return 0


if __name__ == '__main__':
    # The dev supervisor provides both values and owns the Vite process.
    sys.exit(run(Path(os.environ['COG_SOURCE_DATA']).resolve(), int(os.environ['API_PORT'])))
