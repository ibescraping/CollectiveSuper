from __future__ import annotations
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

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

    def test_initialized_notification_does_not_initialize_session(self):
        response=self.server.handle({"jsonrpc":"2.0","method":"notifications/initialized"})
        self.assertIsNone(response)
        self.assertFalse(self.server.initialized)
        blocked=self.server.handle({"jsonrpc":"2.0","id":1,"method":"tools/list"})
        self.assertEqual(blocked["error"]["code"],-32002)

    def test_only_initialize_request_enables_session(self):
        self.assertIsNone(self.server.handle({"jsonrpc":"2.0","method":"notifications/initialized"}))
        response=self.server.handle({
            "jsonrpc":"2.0","id":"init-1","method":"initialize",
            "params":{"protocolVersion":"2025-06-18"}
        })
        self.assertEqual(response["id"],"init-1")
        self.assertTrue(self.server.initialized)

    def test_non_object_json_values_return_invalid_request(self):
        for value in ([], [1], "scalar", 7, True, None):
            with self.subTest(value=value):
                response=self.server.handle(value)
                self.assertEqual(response["error"]["code"],-32600)
                self.assertIsNone(response["id"])

    def test_invalid_request_ids_are_rejected(self):
        self.server.initialized=True
        for request_id in (None, True, False, 1.5, 2**53, -(2**53), ["id"], {"id":1}):
            with self.subTest(request_id=request_id):
                response=self.server.handle({
                    "jsonrpc":"2.0","id":request_id,"method":"tools/call",
                    "params":{"name":"android_bridge_health","arguments":{}}
                })
                self.assertEqual(response["error"]["code"],-32600)
                self.assertIsNone(response["id"])
        self.bridge.health.assert_not_called()

    def test_requests_without_ids_are_rejected_before_tool_dispatch(self):
        self.server.initialized=True
        response=self.server.handle({
            "jsonrpc":"2.0","method":"tools/call",
            "params":{"name":"android_bridge_health","arguments":{}}
        })
        self.assertEqual(response["error"]["code"],-32600)
        self.bridge.health.assert_not_called()

    def test_notifications_with_ids_are_rejected(self):
        response=self.server.handle({
            "jsonrpc":"2.0","id":"notification-id","method":"notifications/initialized"
        })
        self.assertEqual(response["error"]["code"],-32600)
        self.assertFalse(self.server.initialized)

    def test_non_object_params_are_rejected(self):
        self.server.initialized=True
        for params in ([], "bad", 1, True, None):
            with self.subTest(params=params):
                response=self.server.handle({
                    "jsonrpc":"2.0","id":1,"method":"tools/call","params":params
                })
                self.assertEqual(response["error"]["code"],-32602)
        self.bridge.health.assert_not_called()

    def test_tool_schema_rejects_extra_missing_and_wrong_type_arguments(self):
        self.server.initialized=True
        invalid_requests=[
            {"name":"android_bridge_health","arguments":{"shell":True}},
            {"name":"android_list_allowlisted_packages","arguments":{}},
            {"name":"android_list_allowlisted_packages","arguments":{"serial":123}},
            {"name":"android_start_frida_observer","arguments":{
                "serial":"emulator-5554","package":"com.example.ownedtest","owner_authorized":1
            }},
            {"name":"android_get_frida_session","arguments":{"session_id":"../other"}},
        ]
        for index,arguments in enumerate(invalid_requests):
            with self.subTest(arguments=arguments):
                response=self.server.handle({
                    "jsonrpc":"2.0","id":index+1,"method":"tools/call","params":arguments
                })
                self.assertEqual(response["error"]["code"],-32602)
        self.bridge.health.assert_not_called()
        self.bridge.packages.assert_not_called()
        self.bridge.start_observer.assert_not_called()
        self.bridge.session.assert_not_called()

    def test_tool_schema_allows_valid_arguments_and_dispatches_once(self):
        self.server.initialized=True
        self.bridge.packages.return_value={"packages":["com.example.ownedtest"]}
        response=self.server.handle({
            "jsonrpc":"2.0","id":8,"method":"tools/call",
            "params":{"name":"android_list_allowlisted_packages","arguments":{"serial":"emulator-5554"}}
        })
        self.assertFalse(response["result"]["isError"])
        self.bridge.packages.assert_called_once_with("emulator-5554")

    def test_main_returns_typed_parse_error_and_keeps_processing(self):
        payload=(
            b"{invalid json}\n"
            b'{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n'
        )
        stdin=type("FakeStdin",(),{"buffer":io.BytesIO(payload)})()
        stdout=io.StringIO()
        stderr=io.StringIO()
        with patch.object(MODULE.sys,"stdin",stdin), \
             patch.object(MODULE.sys,"stdout",stdout), \
             patch.object(MODULE.sys,"stderr",stderr):
            result=MODULE.main()
        self.assertEqual(result,0)
        responses=[json.loads(line) for line in stdout.getvalue().splitlines()]
        self.assertEqual(responses[0]["error"]["code"],-32700)
        self.assertEqual(responses[1]["id"],2)
        self.assertEqual(responses[1]["result"]["protocolVersion"],"2025-06-18")

    def test_main_rejects_oversized_frame_with_bounded_read(self):
        class BoundedReader:
            def __init__(self,payload):
                self.payload=payload
                self.read_sizes=[]
            def readline(self,size=-1):
                self.read_sizes.append(size)
                return self.payload[:size]
        reader=BoundedReader(b"x"*(MODULE.MAX_LINE_BYTES+100))
        stdin=type("FakeStdin",(),{"buffer":reader})()
        stdout=io.StringIO()
        stderr=io.StringIO()
        with patch.object(MODULE.sys,"stdin",stdin), \
             patch.object(MODULE.sys,"stdout",stdout), \
             patch.object(MODULE.sys,"stderr",stderr):
            result=MODULE.main()
        self.assertEqual(result,2)
        self.assertEqual(reader.read_sizes,[MODULE.MAX_LINE_BYTES+1])
        self.assertIn("maximum line size",stderr.getvalue())
        self.assertEqual(stdout.getvalue(),"")

    def test_main_handles_non_object_payload_without_process_crash(self):
        payload=(
            b'[]\n'
            b'{"jsonrpc":"2.0","id":"ok","method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n'
        )
        stdin=type("FakeStdin",(),{"buffer":io.BytesIO(payload)})()
        stdout=io.StringIO()
        stderr=io.StringIO()
        with patch.object(MODULE.sys,"stdin",stdin), \
             patch.object(MODULE.sys,"stdout",stdout), \
             patch.object(MODULE.sys,"stderr",stderr):
            result=MODULE.main()
        self.assertEqual(result,0)
        responses=[json.loads(line) for line in stdout.getvalue().splitlines()]
        self.assertEqual(responses[0]["error"]["code"],-32600)
        self.assertEqual(responses[1]["id"],"ok")

    def test_main_rejects_duplicate_keys_and_non_json_constants(self):
        payload=(
            b'{"jsonrpc":"2.0","jsonrpc":"1.0","id":1,"method":"ping"}\n'
            b'{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-06-18","value":NaN}}\n'
        )
        stdin=type("FakeStdin",(),{"buffer":io.BytesIO(payload)})()
        stdout=io.StringIO()
        stderr=io.StringIO()
        with patch.object(MODULE.sys,"stdin",stdin), \
             patch.object(MODULE.sys,"stdout",stdout), \
             patch.object(MODULE.sys,"stderr",stderr):
            result=MODULE.main()
        self.assertEqual(result,0)
        responses=[json.loads(line) for line in stdout.getvalue().splitlines()]
        self.assertEqual([item["error"]["code"] for item in responses],[-32700,-32700])


if __name__=="__main__":
    unittest.main(verbosity=2)
