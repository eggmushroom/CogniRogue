"""Bootstrap the Windows bundle without depending on system Python or Node."""

import argparse
import ctypes
import logging
import os
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 17777  # Keep the same origin across upgrades.


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--no-browser', action='store_true', help='only start the local service')
    args = parser.parse_args()
    if not args.no_browser:
        os.startfile(str(ROOT.parent / 'CogniRogue.exe'))
        return 0
    profile = os.environ.get('LOCALAPPDATA')
    if not profile:
        raise RuntimeError('找不到 Windows 的 LOCALAPPDATA，无法保存游戏数据。')
    data = Path(profile).resolve() / 'CogniRogue'
    data.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s',
                        handlers=[RotatingFileHandler(data / 'launcher.log', maxBytes=512_000,
                                                     backupCount=2, encoding='utf-8')])
    os.environ['COG_DESKTOP'] = '1'
    os.environ['COG_DESKTOP_DATA'] = str(data)
    (data / 'webview').mkdir(exist_ok=True)
    sys.path.insert(0, str(ROOT))  # -I keeps the host's site and PYTHONPATH out.
    try:
        ctypes.WinDLL('msvcp140.dll')
    except OSError as exc:
        raise RuntimeError('缺少 Microsoft Visual C++ v14 x64 运行库，请按 README.txt 的链接安装。') from exc
    import pymupdf  # noqa: F401 — verify the bundled PDF engine before opening the game.
    from server.desktop import run
    return run(data, PORT, no_browser=True)


if __name__ == '__main__':
    try:
        result = main()
    except KeyboardInterrupt:
        result = 0
    except Exception as exc:
        logging.exception('完整版启动失败')
        message = f'启动失败：{exc}\n日志：%LOCALAPPDATA%\\CogniRogue\\launcher.log'
        if sys.stderr is None:
            ctypes.windll.user32.MessageBoxW(None, message, 'CogniRogue', 0x10)
        else:
            print(message, file=sys.stderr)
        result = 1
    raise SystemExit(result)
