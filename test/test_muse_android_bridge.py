from __future__ import annotations

import importlib.util
import os
import stat
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMP_STATE = tempfile.TemporaryDirectory(prefix="muse-android-bridge-test-")
os.environ["MUSE_BRIDGE_STATE"] = TEMP_STATE.name
os.environ["MUSE_ALLOWED_PACKAGES"] = "com.example.ownedtest,org.example.debugclient"

SPEC = importlib.util.spec_from_file_location(
    "muse_android_bridge_under_test",
    ROOT / "tools" / "muse_android_bridge.py",
)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Unable to load Muse Android bridge module.")
BRIDGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BRIDGE)


class MuseAndroidBridgePolicyTests(unittest.TestCase):
    def test_bridge_binds_to_loopback(self) -> None:
        self.assertEqual(BRIDGE.HOST, "127.0.0.1")

    def test_token_is_random_and_private(self) -> None:
        self.assertGreaterEqual(len(BRIDGE.TOKEN), 40)
        mode = stat.S_IMODE(BRIDGE.TOKEN_FILE.stat().st_mode)
        self.assertEqual(mode, 0o600)

    def test_state_directory_is_private(self) -> None:
        mode = stat.S_IMODE(BRIDGE.STATE_DIR.stat().st_mode)
        self.assertEqual(mode, 0o700)

    def test_meta_consumer_and_system_packages_are_blocked(self) -> None:
        blocked = (
            "com.facebook.aura",
            "com.meta.app",
            "com.instagram.android",
            "com.whatsapp",
            "com.android.settings",
            "com.google.android.gms",
        )
        for package in blocked:
            with self.subTest(package=package):
                self.assertTrue(BRIDGE.protected_package(package))

    def test_owned_test_package_is_not_mistaken_for_system_package(self) -> None:
        package = "com.example.ownedtest"
        self.assertFalse(BRIDGE.protected_package(package))
        self.assertIn(package, BRIDGE.ALLOWED_PACKAGES)

    def test_unlisted_package_is_not_allowlisted(self) -> None:
        self.assertNotIn("com.example.otherapp", BRIDGE.ALLOWED_PACKAGES)

    def test_package_identifier_validation(self) -> None:
        self.assertIsNotNone(BRIDGE.PKG_RE.fullmatch("com.example.ownedtest"))
        self.assertIsNone(BRIDGE.PKG_RE.fullmatch("com.example;rm -rf /"))
        self.assertIsNone(BRIDGE.PKG_RE.fullmatch("../outside"))

    def test_device_serial_validation(self) -> None:
        self.assertIsNotNone(BRIDGE.SERIAL_RE.fullmatch("emulator-5554"))
        self.assertIsNone(BRIDGE.SERIAL_RE.fullmatch("emulator-5554; id"))
        self.assertIsNone(BRIDGE.SERIAL_RE.fullmatch("../tmp"))

    def test_cors_origins_are_explicit(self) -> None:
        self.assertIn("http://localhost:5173", BRIDGE.ALLOWED_ORIGINS)
        self.assertNotIn("https://attacker.example", BRIDGE.ALLOWED_ORIGINS)

    def test_observer_log_redacts_bearer_jwt_and_email(self) -> None:
        raw = (
            b"Authorization: Bearer secret-token-value\\n"
            b"eyJabcdefghijk.abcdefghijk.abcdefghijk\\n"
            b"contact=user@example.com\\n"
            b"observer_ready\\n"
        )
        safe = BRIDGE.sanitize_observer_log(raw)
        self.assertNotIn("secret-token-value", safe)
        self.assertNotIn("eyJabcdefghijk", safe)
        self.assertNotIn("user@example.com", safe)
        self.assertIn("[REDACTED]", safe)
        self.assertIn("[REDACTED_JWT]", safe)
        self.assertIn("[REDACTED_EMAIL]", safe)
        self.assertIn("observer_ready", safe)


if __name__ == "__main__":
    unittest.main(verbosity=2)
