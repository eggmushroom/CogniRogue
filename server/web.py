"""Service health and the local single-page application fallback."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response

from .bank_catalog import banks
from .model_config import config
from .runtime import DESKTOP, DIST, PROJECT_VERSION, RuntimeDep

router = APIRouter()


@router.get("/api/health")
def health(ctx: RuntimeDep) -> dict[str, Any]:
    with ctx.runner.lock:
        rows = banks(ctx.paths)
    cfg = config(ctx.paths)
    return {"ok": True, "version": PROJECT_VERSION, "apiVersion": 1, "desktop": DESKTOP, "banks": len(rows), "generated": sum(row["kind"] == "generated" for row in rows), "canGenerate": bool(cfg["key"]), "model": cfg["model"], "baseUrl": cfg["baseUrl"]}


@router.get("/{path:path}")
def static_page(path: str = "") -> Response:
    target = (DIST / (path or "index.html")).resolve()
    if target.is_relative_to(DIST.resolve()) and target.is_file():
        return FileResponse(target, headers={"Cache-Control": "no-store"})
    if path in {"", "index.html"}:
        return HTMLResponse('<!doctype html><meta charset="utf-8"><title>CogniRogue</title><body style="font:16px/1.8 system-ui;padding:14vh 8vw;background:#12100e;color:#e8e2d6"><h1>还没构建</h1><p>先运行 <code>npm run build</code>，然后刷新页面。</p></body>')
    return PlainTextResponse(f"没有这个文件：/{path}", status_code=404)
