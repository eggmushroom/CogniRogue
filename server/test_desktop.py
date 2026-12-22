"""Lifecycle tests use temporary storage and never open a real browser."""
from io import StringIO
from pathlib import Path
import tempfile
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
                    self.assertEqual(desktop.run(data, 0), 0)
                    self.assertIn('已在运行', output.getvalue())
                    serve.assert_not_called()
            with (data / 'instance.lock').open('a+b') as guard:
                self.assertTrue(desktop.claim(guard))

    def test_failed_start_releases_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with patch.object(desktop, 'serve', side_effect=RuntimeError('startup failed')):
                with self.assertRaisesRegex(RuntimeError, 'startup failed'):
                    desktop.run(data, 0)
            with patch.object(desktop, 'serve') as serve:
                self.assertEqual(desktop.run(data, 0), 0)
                serve.assert_called_once()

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
