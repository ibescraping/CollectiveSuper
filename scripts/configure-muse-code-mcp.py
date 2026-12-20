#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SERVER_KEY = "super-collective-android"
SETTINGS_PATH = Path.home() / ".config" / "muse" / "settings.json"


def desired_entry(repo_root: Path) -> dict[str, Any]:
    server_script = (repo_root / "tools" / "muse_code_android_mcp.py").resolve()
    if not server_script.is_file():
        raise FileNotFoundError(f"Muse Code MCP server file does not exist: {server_script}")
    return {
        "transport": "stdio",
        "command": "python3",
        "args": [str(server_script)],
        "mode": "optional",
    }


def load_settings(path: Path) -> dict[str, Any]:
    if path.is_symlink():
        raise ValueError(f"Refusing to follow a settings symlink: {path}")
    if not path.exists():
        return {}
    if not path.is_file():
        raise ValueError(f"Settings path is not a regular file: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Existing Muse Code settings are not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("Existing Muse Code settings root must be a JSON object.")
    return data


def atomic_write(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=".settings.", suffix=".tmp", dir=path.parent)
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp_path, 0o600)
        os.replace(temp_path, path)
        os.chmod(path, 0o600)
    finally:
        try:
            temp_path.unlink()
        except FileNotFoundError:
            pass


def backup_existing(path: Path) -> Path | None:
    if not path.exists():
        return None
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = path.with_name(f"{path.name}.backup-{stamp}")
    suffix = 1
    while backup.exists():
        backup = path.with_name(f"{path.name}.backup-{stamp}-{suffix}")
        suffix += 1
    shutil.copy2(path, backup)
    os.chmod(backup, 0o600)
    return backup


def configure(path: Path, repo_root: Path, remove: bool = False) -> tuple[str, Path | None]:
    settings = load_settings(path)
    servers = settings.get("mcpServers")
    if servers is None:
        servers = {}
    if not isinstance(servers, dict):
        raise ValueError("The existing mcpServers setting must be a JSON object.")

    if remove:
        if SERVER_KEY not in servers:
            return "No Super Collective MCP entry was present; settings left unchanged.", None
        backup = backup_existing(path)
        del servers[SERVER_KEY]
        if servers:
            settings["mcpServers"] = servers
        else:
            settings.pop("mcpServers", None)
        atomic_write(path, settings)
        return "Removed only the Super Collective MCP entry.", backup

    entry = desired_entry(repo_root)
    if servers.get(SERVER_KEY) == entry:
        return "The Super Collective MCP entry is already current; settings left unchanged.", None
    backup = backup_existing(path)
    servers[SERVER_KEY] = entry
    settings["mcpServers"] = servers
    atomic_write(path, settings)
    return "Configured the Super Collective MCP server and preserved the other settings.", backup


def main() -> int:
    parser = argparse.ArgumentParser(description="Safely configure the Super Collective MCP server for Muse Code.")
    parser.add_argument("--remove", action="store_true", help="Remove only the Super Collective MCP entry.")
    parser.add_argument("--settings-path", type=Path, default=SETTINGS_PATH, help=argparse.SUPPRESS)
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[1], help=argparse.SUPPRESS)
    args = parser.parse_args()

    if os.geteuid() == 0:
        parser.error("Run this as the desktop user, not root.")
    path = args.settings_path.expanduser().resolve(strict=False)
    root = args.repo_root.expanduser().resolve(strict=True)
    status, backup = configure(path, root, args.remove)
    print(status)
    print(f"Settings file: {path}")
    if backup:
        print(f"Backup: {backup}")
    if not args.remove:
        print("Muse Code should be restarted. Run /mcp to verify the registered tools.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
