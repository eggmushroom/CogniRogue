"""Build and prepare local Node workers, including per-topic inputs and recovery."""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import subprocess
from pathlib import Path
from typing import Any

from . import answer_store, job_trace, pdf_document, question_source
from .document_store import document, require_imported_plan
from .document_transactions import write_json_atomically
from .model_config import config
from .topic_state import topic_progress
from .runtime import DESKTOP, DIST, PACKS, POOL_HELPER, Paths, ROOT, WORKERS


def npm() -> str:
    return shutil.which("npm.cmd") or shutil.which("npm") or "npm"


def node() -> str:
    if DESKTOP:
        return str(ROOT / "runtime" / "node" / "node.exe")
    return shutil.which("node.exe") or shutil.which("node") or "node"


def prepare_workers() -> None:
    if DESKTOP:
        required = [DIST / "index.html", Path(node()), POOL_HELPER, WORKERS / "plan.mjs", WORKERS / "gen.mjs",
                    PACKS / "words.md", ROOT / "tools" / "pdf2md.py"]
        missing = [str(path.relative_to(ROOT)) for path in required if not path.is_file()]
        if missing:
            raise RuntimeError("完整版文件缺失，请完整解压： " + ", ".join(missing))
    else:
        result = subprocess.run([npm(), "run", "service:build"], cwd=ROOT, capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError("无法构建服务任务：" + result.stderr[-1200:])


def recover_bank_transaction(paths: Paths, output: Path | None = None) -> None:
    if output is None:
        for directory in (paths.banks, paths.plans):
            for transaction in list((directory / ".gen-transaction").glob("*")):
                recover_bank_transaction(paths, directory / transaction.name)
        return
    root = output.parent / ".gen-transaction"
    transaction = root / output.name
    manifest = transaction / "commit.json"
    if manifest.is_file():
        for item in json.loads(manifest.read_text(encoding="utf-8")):
            staged, target = Path(item["staged"]), Path(item["target"])
            expected = item["sha256"]
            if staged.exists():
                if hashlib.sha256(staged.read_bytes()).hexdigest() != expected:
                    raise RuntimeError(f"生成事务暂存文件校验失败：{staged.name}")
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(staged, target)
            elif not target.is_file() or hashlib.sha256(target.read_bytes()).hexdigest() != expected:
                raise RuntimeError(f"生成事务文件缺失或校验失败：{target.name}")
        shutil.rmtree(transaction)
    if root.is_dir() and not any(root.iterdir()):
        root.rmdir()


def run_pool_action(payload: dict[str, Any], *, timeout: int) -> dict[str, Any]:
    result = subprocess.run([node(), str(POOL_HELPER)], cwd=ROOT, input=json.dumps(payload),
                            capture_output=True, text=True, encoding="utf-8", timeout=timeout, check=True)
    data = json.loads(result.stdout)
    if not isinstance(data, dict):
        raise ValueError("题库工具返回格式无效。")
    return data


def prepare_pdf_topic(paths: Paths, job: dict) -> None:
    # One worker at a time per document. Publish the ready index last; a failed
    # extraction never hands a partial set of sections to the generator.
    doc_id = job['lock_doc']
    _, plan = require_imported_plan(paths, document(paths, doc_id), job['planId'], stale=True)
    topic = next((item for item in plan['topics'] if item['id'] == job['topicId']), None)
    if topic is None:
        raise ValueError('PDF 章节不在当前计划中。')
    folder = paths.store / 'sections' / doc_id
    ready = folder / (job['topicId'] + '.json')
    index = question_source.read_object(ready) or {}
    if index.get('v') == 2 and index.get('directoryId') == job['planId']:
        match index.get('topics'):
            case [{'id': topic_id, 'sections': list(parts)}] if topic_id == job['topicId'] and parts:
                if all(isinstance(part, dict) and isinstance(part.get('id'), str)
                       and (folder / (part['id'] + '.md')).is_file() for part in parts):
                    return
    sections = pdf_document.extract_sections(paths.docs / f'{doc_id}.pdf', plan, topic)
    folder.mkdir(parents=True, exist_ok=True)
    for meta, text in sections:
        dest = folder / (meta['id'] + '.md')
        draft = dest.with_suffix('.tmp')
        draft.write_text(text, encoding='utf-8')
        os.replace(draft, dest)
    topic['sections'] = [meta for meta, _ in sections]
    write_json_atomically(ready, dict(v=2, tier='toc', name=plan['name'], topics=[topic],
                                      directoryId=job['planId'], notes=[]))


def prepare_feedback(paths: Paths, job: dict[str, Any]) -> None:
    path = paths.store / 'feedback' / f"{job['id']}.json"
    # A recovered task reuses the same input even if more answers have arrived.
    if path.is_file():
        return
    topic_id, bank_id = job['topicId'], job['lock_doc']
    directory = paths.store / 'memory' / bank_id
    after, uses = topic_progress(directory, topic_id)
    snapshot = answer_store.feedback(paths.answers, bank_id, topic_id, after, include_retired=True, uses=uses)
    write_json_atomically(path, snapshot)


def prepare_job_inputs(paths: Paths, job: dict[str, Any]) -> None:
    if job["taskType"] == "review" and job.get("reviewFeedback"):
        prepare_feedback(paths, job)
    if job["taskType"] != "generate":
        return
    if job.get("pdfDirectory"):
        prepare_pdf_topic(paths, job)
    if not job.get("topicId"):
        return
    started = job_trace.now_ms()
    span = secrets.token_hex(8)
    worker = job["traceExecution"]["spanId"]
    job_trace.lifecycle(paths.jobs, job, "feedback", span, "start", parent=worker)
    try:
        prepare_feedback(paths, job)
    except Exception:
        job_trace.lifecycle(paths.jobs, job, "feedback", span, "end", parent=worker, outcome="error", since=started)
        raise
    job_trace.lifecycle(paths.jobs, job, "feedback", span, "end", parent=worker, outcome="ok", since=started)


def prepare_worker(paths: Paths, job: dict[str, Any]) -> tuple[list[str], dict[str, str]]:
    prepare_job_inputs(paths, job)
    task_type = job["taskType"]
    cfg = config(paths)
    env = os.environ.copy()
    env.update(GEN_API_KEY=cfg["key"], GEN_BASE_URL=cfg["baseUrl"], GEN_MODEL=cfg["model"],
               COG_TRACE_ID=job["traceId"], COG_JOB_ID=job["id"],
               COG_PARENT_SPAN_ID=job["traceExecution"]["spanId"])
    script = POOL_HELPER if task_type == "review" else WORKERS / ("plan.mjs" if task_type == "plan" else "gen.mjs")
    return [node(), str(script), *job["args"]], env
