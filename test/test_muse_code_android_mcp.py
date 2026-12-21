from __future__ import annotations
import importlib.util
import unittest
from pathlib import Path
from unittest.mock import Mock

ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location("muse_code_android_mcp",ROOT/"tools"/"muse_code_android_mcp.py")
if SPEC is None or SPEC.loader is None: raise RuntimeError("Cannot load MCP module")
MODULE=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class MuseCodeAndroidMCPTests(unittest.TestCase):
    def setUp(self):
        self.bridge=Mock()
        self.server=MODULE.MuseCodeAndroidMCP(self.bridge)
    def test_initialize(self):
        response=self.server.handle({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}})
        self.assertEqual(response["result"]["protocolVersion"],"2025-06-18")
        self.assertIn("tools",response["result"]["capabilities"])
    def test_unknown_protocol_rejected(self):
        response=self.server.handle({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2099-01-01"}})
        self.assertEqual(response["error"]["code"],-32602)
    def test_tools_require_initialization(self):
        response=self.server.handle({"jsonrpc":"2.0","id":1,"method":"tools/list"})
        self.assertEqual(response["error"]["code"],-32002)
    def test_only_fixed_tools_exposed(self):
        self.server.initialized=True
        names={x["name"] for x in self.server.handle({"jsonrpc":"2.0","id":2,"method":"tools/list"})["result"]["tools"]}
        self.assertEqual(len(names),12)
        self.assertIn("android_start_frida_observer",names)
        self.assertIn("android_get_frida_session_log",names)
        self.assertIn("big5_list_agents",names)
        self.assertIn("big5_get_inbox",names)
        self.assertIn("big5_send_message",names)
        self.assertIn("big5_reply_to_message",names)
        self.assertIn("big5_ack_message",names)
        self.assertNotIn("run_shell_command",names)
    def test_session_log_uses_fixed_local_api(self):
        self.bridge.session_log.return_value={"id":"0123456789abcdef","text":"observer_ready"}
        result=self.server.call_tool("android_get_frida_session_log",{"session_id":"0123456789abcdef"})
        self.assertEqual(result["text"],"observer_ready")
        self.bridge.session_log.assert_called_once_with("0123456789abcdef")
    def test_big5_send_uses_fixed_message_api(self):
        self.server.big5 = Mock()
        self.server.big5.send_message.return_value={"ok":True,"llmTokensUsed":0}
        result=self.server.call_tool("big5_send_message",{
            "recipient_id":"agent:researcher","text":"Please review the latest test result."
        })
        self.assertEqual(result["llmTokensUsed"],0)
        self.server.big5.send_message.assert_called_once_with(
            "agent:researcher","Please review the latest test result."
        )
    def test_big5_reply_uses_fixed_message_api(self):
        self.server.big5 = Mock()
        self.server.big5.reply_to_message.return_value={"ok":True,"status":"completed","llmTokensUsed":0}
        result=self.server.call_tool("big5_reply_to_message",{
            "message_id":"msg-corr-1","status":"completed","text":"Verified result attached."
        })
        self.assertTrue(result["ok"])
        self.server.big5.reply_to_message.assert_called_once_with(
            "msg-corr-1","completed","Verified result attached."
        )

    def test_big5_ack_uses_fixed_message_api(self):
        self.server.big5 = Mock()
        self.server.big5.acknowledge.return_value={"ok":True,"llmTokensUsed":0}
        result=self.server.call_tool("big5_ack_message",{"message_id":"msg-corr-1"})
        self.assertTrue(result["ok"])
        self.server.big5.acknowledge.assert_called_once_with("msg-corr-1")

    def test_big5_reply_posts_to_fixed_correlated_reply_endpoint(self):
        client=MODULE.Big5Client()
        client.request=Mock(return_value={"ok":True,"status":"accepted"})
        result=client.reply_to_message("msg-corr-1","accepted","Starting the requested review.")
        self.assertTrue(result["ok"])
        client.request.assert_called_once_with(
            "POST","/api/sef/big5/muse-code/messages/msg-corr-1/reply",
            {"status":"accepted","text":"Starting the requested review."}
        )

    def test_big5_reply_rejects_invalid_status_before_request(self):
        client=MODULE.Big5Client()
        client.request=Mock()
        with self.assertRaises(MODULE.BridgeError):
            client.reply_to_message("msg-corr-1","execute","run this")
        client.request.assert_not_called()

    def test_big5_reply_rejects_invalid_message_id_before_request(self):
        client=MODULE.Big5Client()
        client.request=Mock()
        with self.assertRaises(MODULE.BridgeError):
            client.reply_to_message("../other","accepted","ack")
        client.request.assert_not_called()
    def test_control_plane_client_rejects_remote_origin(self):
        with self.assertRaises(MODULE.BridgeError):
            MODULE.Big5Client("https://example.com")
    def test_control_plane_client_rejects_unscoped_path(self):
        client=MODULE.Big5Client()
        with self.assertRaises(MODULE.BridgeError):
            client.request("GET","/api/sef/big5/messages")
    def test_start_requires_owner_authorization(self):
        with self.assertRaises(MODULE.BridgeError):
            self.server.call_tool("android_start_frida_observer",{
                "serial":"emulator-5554","package":"com.example.ownedtest","owner_authorized":False})
        self.bridge.start_observer.assert_not_called()
    def test_start_uses_fixed_bridge_method(self):
        self.bridge.start_observer.return_value={"id":"0123456789abcdef"}
        result=self.server.call_tool("android_start_frida_observer",{
            "serial":"emulator-5554","package":"com.example.ownedtest","owner_authorized":True})
        self.assertEqual(result["id"],"0123456789abcdef")
        self.bridge.start_observer.assert_called_once_with("emulator-5554","com.example.ownedtest",True)
    def test_unknown_tools_are_denied(self):
        with self.assertRaises(MODULE.BridgeError):
            self.server.call_tool("run_shell_command",{"command":"id"})
    def test_health_tool_content(self):
        self.server.initialized=True
        self.bridge.health.return_value={"ok":True,"activeSessions":0}
        result=self.server.handle({"jsonrpc":"2.0","id":3,"method":"tools/call",
            "params":{"name":"android_bridge_health","arguments":{}}})
        self.assertFalse(result["result"]["isError"])
        self.assertTrue(result["result"]["structuredContent"]["ok"])
    def test_notifications_have_no_response(self):
        self.assertIsNone(self.server.handle({"jsonrpc":"2.0","method":"notifications/initialized"}))

if __name__=="__main__":
    unittest.main(verbosity=2)
