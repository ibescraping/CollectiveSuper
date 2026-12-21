from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "configure_muse_code_mcp",
    ROOT / "scripts" / "configure-muse-code-mcp.py",
)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load Muse Code configuration helper.")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ConfigureMuseCodeMCPTests(unittest.TestCase):
    def test_add_preserves_existing_settings_and_servers(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            repo = root / "repo"
            (repo / "tools").mkdir(parents=True)
            (repo / "tools" / "muse_code_android_mcp.py").write_text("# MCP server\n", encoding="utf-8")
            settings = root / ".config" / "muse" / "settings.json"
            settings.parent.mkdir(parents=True)
            settings.write_text(json.dumps({
                "schema_version": 1,
                "model": "muse-spark",
                "mcpServers": {
                    "existing-server": {"transport": "stdio", "command": "python3", "args": ["other.py"]}
                }
            }), encoding="utf-8")

            message, backup = MODULE.configure(settings, repo, False)
            self.assertIn("Configured", message)
            self.assertIsNotNone(backup)
            current = json.loads(settings.read_text(encoding="utf-8"))
            self.assertEqual(current["model"], "muse-spark")
            self.assertIn("existing-server", current["mcpServers"])
            entry = current["mcpServers"][MODULE.SERVER_KEY]
            self.assertEqual(entry["transport"], "stdio")
            self.assertEqual(entry["mode"], "optional")
            self.assertTrue(Path(entry["args"][0]).is_absolute())

    def test_remove_only_removes_our_entry(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            repo = root / "repo"
            (repo / "tools").mkdir(parents=True)
            (repo / "tools" / "muse_code_android_mcp.py").write_text("# MCP server\n", encoding="utf-8")
            settings = root / "settings.json"
            settings.write_text(json.dumps({
                "model": "muse-spark",
                "mcpServers": {
                    "existing-server": {"transport": "stdio"},
                    MODULE.SERVER_KEY: {"transport": "stdio"}
                }
            }), encoding="utf-8")
            MODULE.configure(settings, repo, True)
            current = json.loads(settings.read_text(encoding="utf-8"))
            self.assertEqual(current["model"], "muse-spark")
            self.assertEqual(list(current["mcpServers"]), ["existing-server"])

    def test_invalid_json_is_preserved_and_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            settings = root / "settings.json"
            original = "{invalid"
            settings.write_text(original, encoding="utf-8")
            with self.assertRaises(ValueError):
                MODULE.configure(settings, root, False)
            self.assertEqual(settings.read_text(encoding="utf-8"), original)

    def test_symlink_settings_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = root / "target.json"
            target.write_text("{}", encoding="utf-8")
            link = root / "settings.json"
            link.symlink_to(target)
            with self.assertRaises(ValueError):
                MODULE.configure(link, root, False)


if __name__ == "__main__":
    unittest.main(verbosity=2)
