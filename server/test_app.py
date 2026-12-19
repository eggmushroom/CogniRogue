import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from server import document_store, documents, web
from server.app import create_app, create_runtime


class AppCompositionTests(unittest.IsolatedAsyncioTestCase):
    async def test_apps_have_independent_storage_and_worker_lifetimes(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        first, second = create_app(root / 'one'), create_app(root / 'two')
        a, b = first.state.runtime, second.state.runtime
        self.assertIsNot(a.previews, b.previews)
        with patch('server.lifecycle.prepare_workers'):
            async with first.router.lifespan_context(first):
                async with second.router.lifespan_context(second):
                    a.paths.docs.joinpath('book.json').write_text('{"docId":"book"}', encoding='utf-8')
                    self.assertEqual(document_store.document(a.paths, 'book')['docId'], 'book')
                    self.assertEqual(documents.list_documents(b), [])
                self.assertTrue(b.runner.stopping.is_set())
                self.assertFalse(a.runner.stopping.is_set())
        self.assertTrue(a.runner.stopping.is_set())

    def test_health_advertises_the_answer_ledger_api_contract(self) -> None:
        self.ctx = create_runtime(Path(self.enterContext(tempfile.TemporaryDirectory())))
        self.assertEqual(web.health(self.ctx)['apiVersion'], 1)
