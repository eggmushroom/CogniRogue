"""Resolve the effective model configuration for HTTP requests and background tasks."""
from __future__ import annotations

import json
import os

from fastapi import HTTPException

from .runtime import Paths


def saved_config(paths: Paths) -> dict[str, str]:
    try:
        saved = json.loads(paths.config_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return saved if isinstance(saved, dict) else {}


def config(paths: Paths) -> dict[str, str]:
    saved = saved_config(paths)
    return {
        "baseUrl": os.environ.get("GEN_BASE_URL") or saved.get("baseUrl", ""),
        "key": os.environ.get("GEN_API_KEY") or saved.get("key", ""),
        "model": os.environ.get("GEN_MODEL") or saved.get("model", ""),
    }


def require_model(paths: Paths) -> None:
    if not config(paths)["key"]:
        raise HTTPException(400, "请先在「设置 → 全局模型」中配置模型。")
