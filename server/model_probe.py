"""Read-only checks for the same chat-completions gateways used by the worker."""
import json
import socket
import ssl
import time
from http.client import HTTPException as ProtocolError
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from fastapi import HTTPException


class NoRedirect(HTTPRedirectHandler):
    # A gateway must never forward the supplied bearer credential to another URL.
    def redirect_request(self, *args, **kwargs):
        return None


def endpoint(value: str) -> str:
    value = value.strip().rstrip('/')
    try:
        url = urlsplit(value)
        if (url.scheme in ('https', 'http') and url.hostname and url.username is None
                and not url.query and not url.fragment and url.port != 0
                and not any(c.isspace() or c == '\\' for c in value)):
            if url.path.endswith(('/models', '/chat/completions')):
                raise HTTPException(400, '请填接口根地址，不要包含 /models 或 /chat/completions。')
            return value
    except ValueError:
        pass
    raise HTTPException(400, '请填写有效的 HTTP(S) 接口根地址，不要包含账号、查询参数或片段。')


def probe(cfg: dict[str, str], *, listing: bool) -> dict:
    if not cfg['key']:
        raise HTTPException(400, '请先填写 API 密钥。')
    if not listing and not cfg['model']:
        raise HTTPException(400, '请先选择或填写模型名称。')
    path = '/models' if listing else '/chat/completions'
    body = None if listing else json.dumps({
        'model': cfg['model'], 'messages': [{'role': 'user', 'content': 'Reply only with OK.'}],
        'max_tokens': 16, 'stream': False,
    }).encode()
    headers = {'Authorization': 'Bearer ' + cfg['key'], 'Accept': 'application/json'}
    if body:
        headers['Content-Type'] = 'application/json'
    started = time.monotonic()
    try:
        request = Request(endpoint(cfg['baseUrl']) + path, data=body, headers=headers)
        with build_opener(NoRedirect).open(request, timeout=12) as response:
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise HTTPException(502, '接口响应过大，请检查接口地址。')
            data = json.loads(raw)
    except HTTPError as exc:
        exc.close()
        reason = {400: '请检查模型名称和接口参数', 401: '密钥无效或已过期', 402: '账户余额不足',
                  403: '当前密钥没有访问权限', 404: '不支持模型列表，请手动输入模型名称' if listing else '请检查接口地址或模型名称',
                  429: '请求过于频繁或额度不足，请稍后重试'}.get(exc.code, '请检查服务地址和供应商状态')
        raise HTTPException(502, f'HTTP {exc.code} · {reason}') from None
    except (URLError, OSError, ProtocolError) as exc:
        cause = getattr(exc, 'reason', exc)
        if isinstance(cause, (TimeoutError, socket.timeout)):
            raise HTTPException(504, '连接超时，请检查网络或稍后重试。') from None
        if isinstance(cause, ssl.SSLError):
            raise HTTPException(502, '无法验证接口的 TLS 证书。') from None
        raise HTTPException(502, '无法连接到模型服务，请检查接口地址和网络。') from None
    except (ValueError, RecursionError):
        raise HTTPException(502, '请求或响应格式异常，请检查接口地址和密钥。') from None
    elapsed = round((time.monotonic() - started) * 1000)
    if not isinstance(data, dict) or data.get('error'):
        raise HTTPException(502, '模型服务未返回有效结果，请检查配置。')
    if listing:
        rows = data.get('data')
        if not isinstance(rows, list):
            raise HTTPException(502, '接口不支持标准模型列表，请手动输入模型名称。')
        models = sorted({row['id'].strip() for row in rows if isinstance(row, dict)
                         and isinstance(row.get('id'), str) and row['id'].strip()})
        if not models:
            raise HTTPException(502, '没有获取到可选模型，请检查权限或手动输入。')
        return {'ok': True, 'models': models}
    choices = data.get('choices')
    first = choices[0] if isinstance(choices, list) and choices else None
    message = first.get('message') if isinstance(first, dict) else None
    if not isinstance(message, dict) or not isinstance(message.get('content'), str) or not message['content'].strip():
        raise HTTPException(502, '已连接，但模型没有返回有效文本。请检查是否支持对话。')
    return {'ok': True, 'elapsedMs': elapsed}
