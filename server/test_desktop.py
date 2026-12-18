"""Lifecycle tests use temporary storage and never open a real browser."""
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from server import app, desktop


class DesktopTests(unittest.TestCase):
    def test_instance_lock_survives_file_but_not_owner(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with (data / 'instance.lock').open('a+b') as guard:
                self.assertTrue(desktop.claim(guard))
                with patch.object(desktop, 'serve') as serve:
                    self.assertEqual(desktop.run(data, 0, False), 0)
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

    def test_shutdown_does_not_dispatch_next_job_or_leave_a_worker(self):
        process, thread = Mock(), Mock()
        running = {'state': 'running', '_thread': thread, '_process': process, 'lines': [], 'lock_doc': 'a'}
        queued = {'state': 'queued', 'lock_doc': 'b'}
        with patch.multiple(app, jobs={'a': running, 'b': queued}, service_stop=threading.Event(),
                            study_refill_wakeup=threading.Event(), refill_thread=None), \
             patch.object(app, 'terminate_job_process') as terminate:
            thread.join.side_effect = lambda **kwargs: app.dispatch_jobs()
            app.shutdown()
            terminate.assert_called_once_with(process)
            self.assertTrue(running['_cancel_requested'])
            self.assertEqual(thread.join.call_count, 2)
            self.assertEqual(queued['state'], 'queued')
