#!/usr/bin/env python3
from __future__ import annotations
import hmac, json, os, re, secrets, shutil, signal, subprocess, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
OBSERVER = ROOT / "frida" / "muse_runtime_observer.js"
STATE_DIR = Path(os.environ.get("MUSE_BRIDGE_STATE", Path.home() / ".local" / "state" / "muse-android-bridge"))
TOKEN_FILE = Path(os.environ.get("MUSE_BRIDGE_TOKEN_FILE", STATE_DIR / "operator.token"))
HOST, PORT = "127.0.0.1", int(os.environ.get("MUSE_BRIDGE_PORT", "8766"))
MAX_BODY, MAX_SESSIONS = 16 * 1024, 4
ALLOWED_PACKAGES = {v.strip() for v in os.environ.get("MUSE_ALLOWED_PACKAGES", "").split(",") if v.strip()}
ALLOWED_ORIGINS = {v.strip() for v in os.environ.get(
    "MUSE_BRIDGE_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"
).split(",") if v.strip()}
PROTECTED_PREFIXES = ("com.facebook.", "com.meta.", "com.instagram.", "com.whatsapp.", "com.android.", "com.google.android.")
PKG_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$")
SERIAL_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
os.chmod(STATE_DIR, 0o700)
if not TOKEN_FILE.exists():
    TOKEN_FILE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    TOKEN_FILE.write_text(secrets.token_urlsafe(48), encoding="utf-8")
    os.chmod(TOKEN_FILE, 0o600)
TOKEN = TOKEN_FILE.read_text(encoding="utf-8").strip()
if len(TOKEN) < 40:
    raise RuntimeError("Operator token file is invalid; rotate it before restart.")
LOCK = threading.RLock()
SESSIONS: dict[str, dict] = {}

def run_checked(args: list[str], timeout: float = 6.0) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, check=False, capture_output=True, text=True, timeout=timeout,
                          env={**os.environ, "LC_ALL": "C"})

def protected_package(package: str) -> bool:
    return any(package == prefix[:-1] or package.startswith(prefix) for prefix in PROTECTED_PREFIXES)

def device_list() -> dict:
    if not shutil.which("adb"):
        return {"adbAvailable": False, "devices": [], "stderr": "adb is absent from PATH."}
    result = run_checked(["adb", "devices", "-l"], timeout=6)
    devices = []
    for line in result.stdout.splitlines()[1:]:
        parts = line.strip().split()
        if len(parts) < 2 or parts[1] != "device":
            continue
        serial = parts[0]
        if not SERIAL_RE.fullmatch(serial):
            continue
        props = {}
        for prop in ("ro.product.model", "ro.product.manufacturer", "ro.build.version.release",
                     "ro.build.version.sdk", "ro.product.cpu.abilist", "ro.build.type", "ro.debuggable"):
            props[prop] = run_checked(["adb", "-s", serial, "shell", "getprop", prop], timeout=3).stdout.strip()[:160]
        devices.append({
            "serial": serial, "model": props["ro.product.model"], "manufacturer": props["ro.product.manufacturer"],
            "androidRelease": props["ro.build.version.release"], "apiLevel": props["ro.build.version.sdk"],
            "abis": props["ro.product.cpu.abilist"].split(",") if props["ro.product.cpu.abilist"] else [],
            "buildType": props["ro.build.type"], "debuggable": props["ro.debuggable"] == "1"
        })
    return {"adbAvailable": True, "devices": devices, "adbExitCode": result.returncode, "stderr": result.stderr.strip()[:500]}

def installed_packages(serial: str) -> list[str]:
    if not SERIAL_RE.fullmatch(serial):
        raise ValueError("Invalid device serial.")
    result = run_checked(["adb", "-s", serial, "shell", "pm", "list", "packages", "-3"], timeout=12)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "ADB package listing failed.")
    return sorted({p for line in result.stdout.splitlines()
                   if PKG_RE.fullmatch(p := line.removeprefix("package:").strip())})

def frida_version() -> dict:
    if not shutil.which("frida"):
        return {"installed": False, "version": None, "error": "frida CLI is absent from PATH."}
    try:
        result = run_checked(["frida", "--version"], timeout=4)
        return {"installed": result.returncode == 0, "version": result.stdout.strip()[:80] or None,
                "error": result.stderr.strip()[:250] or None}
    except subprocess.TimeoutExpired:
        return {"installed": False, "version": None, "error": "frida --version timed out."}

def sanitize_observer_log(raw_log: bytes) -> str:
    text = raw_log.decode("utf-8", "replace")
    text = re.sub(r"(?i)(authorization\s*[:=]\s*bearer\s+)[^\s,;]+", r"\1[REDACTED]", text)
    text = re.sub(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}", "[REDACTED_JWT]", text)
    text = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "[REDACTED_EMAIL]", text)
    return text[:16384]


class Handler(BaseHTTPRequestHandler):
    server_version = "MuseAndroidBridge/1.0"
    def log_message(self, fmt: str, *args) -> None:
        print("[http] " + (fmt % args), flush=True)
    def _origin_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self._origin_headers()
        self.end_headers()
        self.wfile.write(body)
    def _authorized(self) -> bool:
        return hmac.compare_digest(self.headers.get("Authorization", "").encode(), ("Bearer " + TOKEN).encode())
    def _body(self) -> dict:
        length = self.headers.get("Content-Length", "")
        if not length.isdigit() or int(length) > MAX_BODY:
            raise ValueError("Invalid or oversized request body.")
        data = json.loads(self.rfile.read(int(length)).decode("utf-8") or "{}")
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object.")
        return data
    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and origin not in ALLOWED_ORIGINS:
            return self._send(403, {"error": "Origin is not allowed."})
        self.send_response(204)
        self._origin_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()
    def do_GET(self) -> None:
        if not self._authorized():
            return self._send(401, {"error": "Bearer authentication required."})
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/v1/health":
                return self._send(200, {"ok": True, "service": "muse-android-bridge", "bind": HOST,
                    "frida": frida_version(), "observer": OBSERVER.is_file(),
                    "allowedPackageCount": len(ALLOWED_PACKAGES), "activeSessions": len(SESSIONS)})
            if parsed.path == "/v1/devices":
                return self._send(200, device_list())
            if parsed.path == "/v1/packages":
                serial = parse_qs(parsed.query).get("serial", [""])[0]
                packages = installed_packages(serial)
                return self._send(200, {"serial": serial,
                    "eligible": [p for p in packages if p in ALLOWED_PACKAGES and not protected_package(p)],
                    "blocked": [p for p in packages if protected_package(p)]})
            if parsed.path.startswith("/v1/sessions/"):
                parts = parsed.path.strip("/").split("/")
                if len(parts) == 4 and parts[3] == "log":
                    session_id = parts[2]
                    if not re.fullmatch(r"[a-f0-9]{16}", session_id):
                        return self._send(400, {"error": "Invalid session identifier."})
                    with LOCK:
                        session = SESSIONS.get(session_id)
                        if not session:
                            return self._send(404, {"error": "Session not found."})
                        log_path = Path(session["logPath"])
                        if not log_path.is_file() or log_path.is_symlink():
                            return self._send(404, {"error": "Session log is unavailable."})
                        file_size = log_path.stat().st_size
                        with log_path.open("rb") as log_file:
                            start = max(0, file_size - 16384)
                            log_file.seek(start)
                            raw_log = log_file.read(16384)
                    text = sanitize_observer_log(raw_log)
                    return self._send(200, {
                        "id": session_id,
                        "text": text,
                        "bytes": len(raw_log),
                        "truncated": start > 0
                    })
                if len(parts) == 3:
                    session_id = parts[2]
                    if not re.fullmatch(r"[a-f0-9]{16}", session_id):
                        return self._send(400, {"error": "Invalid session identifier."})
                    with LOCK:
                        session = SESSIONS.get(session_id)
                        if not session:
                            return self._send(404, {"error": "Session not found."})
                        code = session["process"].poll()
                        return self._send(200, {"id": session_id, "serial": session["serial"], "package": session["package"],
                            "status": "running" if code is None else "exited", "exitCode": code,
                            "startedAt": session["startedAt"], "log": session["logPath"]})
            return self._send(404, {"error": "Unknown endpoint."})
        except FileNotFoundError as exc:
            return self._send(503, {"error": str(exc)[:250]})
        except subprocess.TimeoutExpired:
            return self._send(504, {"error": "Android tooling timed out."})
        except Exception as exc:
            return self._send(400, {"error": str(exc)[:400]})
    def do_POST(self) -> None:
        if not self._authorized():
            return self._send(401, {"error": "Bearer authentication required."})
        try:
            data = self._body()
            if self.path == "/v1/sessions/start":
                serial, package = str(data.get("serial", "")), str(data.get("package", ""))
                if not SERIAL_RE.fullmatch(serial):
                    return self._send(400, {"error": "Valid connected ADB serial required."})
                if not PKG_RE.fullmatch(package):
                    return self._send(400, {"error": "Invalid Android package identifier."})
                if protected_package(package):
                    return self._send(403, {"error": "Meta and system packages are outside this test scope."})
                if package not in ALLOWED_PACKAGES:
                    return self._send(403, {"error": "Package is not listed in MUSE_ALLOWED_PACKAGES."})
                if data.get("ownerAuthorized") is not True:
                    return self._send(403, {"error": "Explicit ownership or written test authorization required."})
                if not OBSERVER.is_file():
                    return self._send(503, {"error": "Frida observer script is missing."})
                if package not in installed_packages(serial):
                    return self._send(404, {"error": "Package is not installed on this ADB device."})
                if not frida_version()["installed"]:
                    return self._send(503, {"error": "Frida CLI is not installed."})
                with LOCK:
                    for old_id, old in list(SESSIONS.items()):
                        if old["process"].poll() is not None:
                            try: old["logFile"].close()
                            except Exception: pass
                            SESSIONS.pop(old_id, None)
                    if len(SESSIONS) >= MAX_SESSIONS:
                        return self._send(429, {"error": "Session capacity reached."})
                    session_id = uuid.uuid4().hex[:16]
                    log_path = STATE_DIR / (session_id + ".log")
                    log_file = log_path.open("ab", buffering=0)
                    command = ["frida", "-D", serial, "-f", package, "-l", str(OBSERVER), "--no-pause"]
                    process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=log_file, stderr=subprocess.STDOUT,
                                               start_new_session=True, close_fds=True)
                    SESSIONS[session_id] = {"process": process, "serial": serial, "package": package,
                        "startedAt": time.time(), "logPath": str(log_path), "logFile": log_file}
                return self._send(202, {"ok": True, "id": session_id, "status": "starting",
                                        "commandClass": "fixed-frida-observer"})
            if self.path.startswith("/v1/sessions/") and self.path.endswith("/stop"):
                session_id = self.path.split("/")[-2]
                with LOCK:
                    session = SESSIONS.get(session_id)
                    if not session:
                        return self._send(404, {"error": "Session not found."})
                    if session["process"].poll() is None:
                        os.killpg(session["process"].pid, signal.SIGTERM)
                    session["logFile"].close()
                    SESSIONS.pop(session_id, None)
                return self._send(200, {"ok": True, "id": session_id, "status": "stopped"})
            return self._send(404, {"error": "Unknown endpoint."})
        except FileNotFoundError as exc:
            return self._send(503, {"error": str(exc)[:250]})
        except subprocess.TimeoutExpired:
            return self._send(504, {"error": "Android tooling timed out."})
        except Exception as exc:
            return self._send(400, {"error": str(exc)[:400]})

def main() -> None:
    if HOST != "127.0.0.1":
        raise RuntimeError("Bridge must remain loopback-only.")
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print("Muse Android Bridge listening on http://%s:%s" % (HOST, PORT), flush=True)
    print("Operator token file: %s" % TOKEN_FILE, flush=True)
    print("Set MUSE_ALLOWED_PACKAGES to app IDs you own or are authorized to test.", flush=True)
    print("Fixed observer: %s" % OBSERVER, flush=True)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        server.server_close()
        with LOCK:
            for session in list(SESSIONS.values()):
                process = session["process"]
                if process.poll() is None:
                    try: os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError: pass
                try: session["logFile"].close()
                except Exception: pass
            SESSIONS.clear()

if __name__ == "__main__":
    main()
