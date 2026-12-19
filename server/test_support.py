import asyncio
import json
import tempfile
import unittest
from pathlib import Path

from starlette.requests import Request

from server import uploads
from server.app import create_runtime


class RuntimeTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.ctx = create_runtime(Path(self.enterContext(tempfile.TemporaryDirectory())))
        self.runner = self.ctx.runner


class DocumentTestCase(RuntimeTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.ctx.paths.plans.mkdir()

    def configure_model(self) -> None:
        self.ctx.paths.config_file.write_text('{"key":"test"}', encoding="utf-8")

    def upload(self) -> dict:
        async def receive() -> dict:
            return {"type": "http.request", "body": "# 小书\n## 基础\n对象是数据。\n## 进阶\n引用连接对象。".encode(), "more_body": False}
        return asyncio.run(uploads.upload_doc(self.ctx, Request({"type": "http"}, receive), "book.md"))

    def planned_document(self, *, imported=True) -> dict:
        doc = self.upload()
        doc_id = doc["docId"]
        plan_id = doc_id + "-preview"
        doc["planId"] = plan_id
        if imported:
            doc["importedPlanId"] = plan_id
        topics = [{"id": "t_" + "a" * 24, "title": "Basics"}, {"id": "t_" + "b" * 24, "title": "Advanced"}]
        (self.ctx.paths.plans / f"{plan_id}.json").write_text(json.dumps({"v": 2, "topics": topics}), encoding="utf-8")
        (self.ctx.paths.docs / f"{doc_id}.json").write_text(json.dumps(doc), encoding="utf-8")
        return doc
