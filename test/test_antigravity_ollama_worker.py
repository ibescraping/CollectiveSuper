from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "antigravity_ollama_worker.py"
SPEC = importlib.util.spec_from_file_location("antigravity_ollama_worker", MODULE_PATH)
assert SPEC and SPEC.loader
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class RedirectHandler(BaseHTTPRequestHandler):
    redirect_hits = 0

    def do_POST(self):
        self.__class__.redirect_hits += 1
        self.send_response(302)
        self.send_header("Location", "http://127.0.0.1:1/capture")
        self.end_headers()

    def log_message(self, *_args):
        pass


class AntigravityOllamaWorkerTests(unittest.TestCase):
    def test_endpoint_requires_clean_https_and_auth_mode(self):
        old = (worker.MCP_URL, worker.MCP_TOKEN, worker.USE_NETWORK_SECRET)
        try:
            worker.MCP_URL = "http://example.com/mcp/antigravity"
            worker.MCP_TOKEN = "secret"
            worker.USE_NETWORK_SECRET = False
            with self.assertRaisesRegex(RuntimeError, "public HTTPS"):
                worker.ensure_config()

            worker.MCP_URL = "https://example.com/mcp/antigravity?token=secret"
            with self.assertRaisesRegex(RuntimeError, "without embedded credentials"):
                worker.ensure_config()

            worker.MCP_URL = "https://example.com/mcp/antigravity"
            worker.MCP_TOKEN = ""
            worker.USE_NETWORK_SECRET = False
            with self.assertRaisesRegex(RuntimeError, "Network Secret"):
                worker.ensure_config()

            worker.USE_NETWORK_SECRET = True
            worker.ensure_config()
        finally:
            worker.MCP_URL, worker.MCP_TOKEN, worker.USE_NETWORK_SECRET = old

    def test_ollama_endpoint_must_be_local(self):
        old = (worker.OLLAMA_BASE_URL, worker.MCP_URL, worker.MCP_TOKEN, worker.USE_NETWORK_SECRET)
        try:
            worker.MCP_URL = "https://example.com/mcp/antigravity"
            worker.MCP_TOKEN = "test-token"
            worker.USE_NETWORK_SECRET = False
            worker.OLLAMA_BASE_URL = "https://ollama.example.com"
            with self.assertRaisesRegex(RuntimeError, "loopback-only local HTTP"):
                worker.ensure_config()
            worker.OLLAMA_BASE_URL = "http://127.0.0.1:11434"
            worker.ensure_config()
        finally:
            worker.OLLAMA_BASE_URL, worker.MCP_URL, worker.MCP_TOKEN, worker.USE_NETWORK_SECRET = old

    def test_workspace_context_skips_secret_named_files(self):
        old_cwd = Path.cwd()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "README.md").write_text("# Workspace\nA safe project readme.", encoding="utf-8")
            (root / "src").mkdir()
            (root / "src" / "app.ts").write_text("export const answer = 42;", encoding="utf-8")
            (root / ".env").write_text("API_KEY=do-not-load-this", encoding="utf-8")
            (root / "credentials.txt").write_text("do-not-load-credentials", encoding="utf-8")
            (root / "private.pem").write_text("private-key-material", encoding="utf-8")
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            os.chdir(root)
            try:
                context = worker.workspace_context("app.ts implementation")
            finally:
                os.chdir(old_cwd)
            self.assertIn("src/app.ts", context)
            self.assertIn("export const answer = 42", context)
            self.assertNotIn("do-not-load-this", context)
            self.assertNotIn("do-not-load-credentials", context)
            self.assertNotIn("private-key-material", context)

    def test_worker_state_is_private_and_atomically_written(self):
        old_state = worker.STATE_PATH
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "private" / "worker-state.json"
            worker.STATE_PATH = target
            try:
                worker.state_save({"pending": {"task-1": {"resultText": "safe result"}}})
                self.assertTrue(target.is_file())
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)
                self.assertEqual(target.parent.stat().st_mode & 0o777, 0o700)
                self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["pending"]["task-1"]["resultText"], "safe result")
            finally:
                worker.STATE_PATH = old_state

    def test_mcp_client_rejects_redirects(self):
        RedirectHandler.redirect_hits = 0
        server = ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        old_url = worker.MCP_URL
        worker.MCP_URL = "http://127.0.0.1:%d/mcp/antigravity" % server.server_port
        try:
            with self.assertRaisesRegex(RuntimeError, "HTTP 302"):
                worker.http_json(
                    worker.MCP_URL,
                    {"jsonrpc": "2.0", "id": 1, "method": "ping"},
                    timeout=5
                )
            self.assertEqual(RedirectHandler.redirect_hits, 1)
        finally:
            worker.MCP_URL = old_url
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
