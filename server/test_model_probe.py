import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from fastapi import HTTPException
from server import model_config, model_probe, model_settings
from server.app import create_runtime


class ModelProbeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / 'gen.json'
        self.file.write_text(json.dumps({'key': 'old-token', 'model': 'old', 'baseUrl': 'https://example.invalid/v1'}))
        self.enterContext(patch.dict(os.environ, GEN_BASE_URL='', GEN_API_KEY='', GEN_MODEL=''))
        self.ctx = create_runtime(self.file.parent)
        self.send = self.enterContext(patch.object(model_probe, 'build_opener')).return_value.open
        self.body = model_settings.ConfigInput(baseUrl='https://example.invalid/v1/', model='new')

    def test_list_and_check_use_pending_settings_without_saving(self):
        before = self.file.read_bytes()
        self.send.return_value = io.BytesIO(b'{"data":[{"id":"b"},{"id":"a"},{"id":"b"},{}]}')
        self.assertEqual(model_settings.list_models(self.ctx, self.body)['models'], ['a', 'b'])
        request = self.send.call_args.args[0]
        self.assertEqual(request.full_url, 'https://example.invalid/v1/models')
        self.assertEqual(request.get_header('Authorization'), 'Bearer old-token')
        self.body.key = 'new-token'
        self.send.return_value = io.BytesIO(b'{"choices":[{"message":{"content":"OK"}}]}')
        self.assertTrue(model_settings.test_connection(self.ctx, self.body)['ok'])
        request = self.send.call_args.args[0]
        self.assertEqual(request.full_url, 'https://example.invalid/v1/chat/completions')
        self.assertEqual(request.get_header('Authorization'), 'Bearer new-token')
        self.assertEqual(json.loads(request.data)['model'], 'new')
        self.assertEqual(self.file.read_bytes(), before)

    def test_key_never_follows_a_changed_address(self):
        self.body.baseUrl = 'https://other.invalid/v1'
        for action in (model_settings.list_models, model_settings.test_connection, model_settings.save_config):
            with self.assertRaises(HTTPException):
                action(self.ctx, self.body)
        self.send.assert_not_called()
        self.assertEqual(model_config.config(self.ctx.paths)['model'], 'old')

    def test_empty_or_incompatible_responses_are_not_success(self):
        for action, response in [(model_settings.list_models, b'{"data":[]}'), (model_settings.test_connection, b'{}'),
                                 (model_settings.test_connection, b'<html>'), (model_settings.test_connection, b'{"choices":[]}')]:
            self.send.return_value = io.BytesIO(response)
            with self.assertRaises(HTTPException):
                action(self.ctx, self.body)

    def test_error_messages_hide_provider_response(self):
        self.send.side_effect = HTTPError('https://example.invalid', 401, 'old-token', {}, io.BytesIO(b'old-token'))
        with self.assertRaises(HTTPException) as error:
            model_settings.test_connection(self.ctx, self.body)
        self.assertIn('401', error.exception.detail)
        self.assertNotIn('old-token', error.exception.detail)
        self.send.side_effect = TimeoutError()
        with self.assertRaises(HTTPException) as error:
            model_settings.test_connection(self.ctx, self.body)
        self.assertEqual(error.exception.status_code, 504)
