"""Lifecycle tests use temporary storage and never open a real browser."""
from io import StringIO
import os
from pathlib import Path
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import Mock, patch

from server import desktop, job_process
from server.app import create_runtime


class DesktopTests(unittest.TestCase):
    def test_instance_lock_survives_file_but_not_owner(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with (data / 'instance.lock').open('a+b') as guard:
                self.assertTrue(desktop.claim(guard))
                with patch.object(desktop, 'serve') as serve, patch('sys.stdout', new_callable=StringIO) as output:
                    self.assertEqual(desktop.run(data, 0, False), 0)
                    self.assertIn('已在运行', output.getvalue())
                    serve.assert_not_called()
            with (data / 'instance.lock').open('a+b') as guard:
                self.assertTrue(desktop.claim(guard))

    def test_missing_browser_releases_lock(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {'COG_BROWSER': 'missing-test-browser'}):
            data = Path(folder)
            with self.assertRaisesRegex(RuntimeError, 'no-browser'):
                desktop.run(data, 0, False)
            with patch.object(desktop, 'serve') as serve:
                self.assertEqual(desktop.run(data, 0, True), 0)
                self.assertIsNone(serve.call_args.args[2])

    def test_embedded_window_uses_persistent_data_and_stops_server_when_closed(self):
        calls = {}

        class FakeServer:
            def __init__(self, config):
                self.started = False
                self.should_exit = False
                self.force_exit = False

            def run(self, sockets):
                self.started = True
                while not self.should_exit and not self.force_exit:
                    time.sleep(0.001)

        class FakeWindow:
            pass

        fake_webview = types.SimpleNamespace(
            create_window=lambda *args, **kwargs: calls.update(window=(args, kwargs)) or FakeWindow(),
            start=lambda **kwargs: calls.update(start=kwargs),
        )
        fake_uvicorn = types.SimpleNamespace(Config=lambda *args, **kwargs: object(), Server=FakeServer)
        data = Path(self.enterContext(tempfile.TemporaryDirectory()))
        listener = types.SimpleNamespace(getsockname=lambda: ('127.0.0.1', 17777))
        with patch.dict('sys.modules', {'webview': fake_webview, 'uvicorn': fake_uvicorn}), \
             patch.object(desktop, 'verify'):
            desktop.serve(data, listener, None, embedded=True)
        self.assertEqual(calls['window'][0][0], 'CogniRogue')
        self.assertEqual(calls['start']['storage_path'], str(data / 'webview'))
        self.assertFalse(calls['start']['private_mode'])

    def test_shutdown_does_not_dispatch_next_job_or_leave_a_worker(self):
        process, thread = Mock(), Mock()
        running = {'state': 'running', '_thread': thread, '_process': process, 'lines': [], 'lock_doc': 'a'}
        queued = {'state': 'queued', 'lock_doc': 'b'}
        runner = create_runtime(Path(self.enterContext(tempfile.TemporaryDirectory()))).runner
        runner.jobs.update(a=running, b=queued)
        with patch.object(job_process, 'terminate_job_process') as terminate:
            thread.join.side_effect = lambda **kwargs: runner.dispatch()
            runner.shutdown()
            terminate.assert_called_once_with(process)
            self.assertTrue(running['_cancel_requested'])
            self.assertEqual(thread.join.call_count, 2)
            self.assertEqual(queued['state'], 'queued')
