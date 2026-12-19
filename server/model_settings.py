"""Global model settings and connection checks."""
from __future__ import annotations

import json
import os
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import model_probe
from .model_config import config, saved_config
from .runtime import Paths, RuntimeDep

router = APIRouter()


class ConfigInput(BaseModel):
    baseUrl: str = ''
    key: str = ''
    model: str = ''


def model_settings(paths: Paths, body: ConfigInput) -> dict[str, str]:
    old = config(paths)
    base = model_probe.endpoint(body.baseUrl)
    base_changed = base != old['baseUrl'].strip().rstrip('/')
    key = body.key.strip()
    model = body.model.strip()
    if not key and old['key'] and base_changed:
        raise HTTPException(400, '更换接口地址后，请重新填写密钥。')
    if (os.environ.get('GEN_BASE_URL') and base_changed
            or os.environ.get('GEN_MODEL') and model != old['model']
            or os.environ.get('GEN_API_KEY') and (key or base_changed)):
        raise HTTPException(400, '当前配置由 GEN_* 环境变量指定，请先修改对应环境变量。')
    if key and (not key.isascii() or not key.isprintable()):
        raise HTTPException(400, '密钥中包含无效字符，请检查粘贴内容。')
    return {'baseUrl': base, 'key': key or old['key'], 'model': model}


@router.post('/api/config/models')
def list_models(ctx: RuntimeDep, body: ConfigInput) -> dict:
    return model_probe.probe(model_settings(ctx.paths, body), listing=True)


@router.post('/api/config/test')
def test_connection(ctx: RuntimeDep, body: ConfigInput) -> dict:
    return model_probe.probe(model_settings(ctx.paths, body), listing=False)


@router.post("/api/config")
def save_config(ctx: RuntimeDep, body: ConfigInput) -> dict[str, Any]:
    saved = model_settings(ctx.paths, body)
    if not saved['model']:
        raise HTTPException(400, '请先选择或填写模型名称。')
    if os.environ.get('GEN_API_KEY'):
        previous = saved_config(ctx.paths)
        saved['key'] = previous.get('key', '') if previous.get('baseUrl') == saved['baseUrl'] else ''
    ctx.paths.store.mkdir(parents=True, exist_ok=True)
    ctx.paths.config_file.write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding="utf-8")
    saved = config(ctx.paths)
    if saved["key"]:
        ctx.runner.wakeup.set()
    return {"ok": True, "canGenerate": bool(saved["key"]), "model": saved["model"], "baseUrl": saved["baseUrl"]}
