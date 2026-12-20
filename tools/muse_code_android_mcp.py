#!/usr/bin/env python3
"""Scoped stdio MCP adapter for the local Super Collective Android/Frida sidecar."""
from __future__ import annotations
import json, os, re, stat, sys, urllib.error, urllib.parse, urllib.request
from pathlib import Path
from typing import Any

SERVER_NAME="super-collective-android-redteam"
SERVER_VERSION="1.0.0"
PROTOCOL_VERSION="2025-06-18"
MAX_LINE_BYTES=256*1024
SESSION_ID_RE=re.compile(r"^[a-f0-9]{16}$")
SERIAL_RE=re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
PACKAGE_RE=re.compile(r"^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$")
TOKEN_PATH=Path(os.environ.get("MUSE_BRIDGE_TOKEN_FILE",str(Path.home()/".local/state/muse-android-bridge/operator.token")))
BRIDGE_URL=os.environ.get("MUSE_BRIDGE_URL","http://127.0.0.1:8766").rstrip("/")
SUPPORTED_PROTOCOLS={PROTOCOL_VERSION,"2025-03-26","2024-11-05"}

class BridgeError(RuntimeError): pass

class BridgeClient:
    def __init__(self,base_url:str=BRIDGE_URL,token_path:Path=TOKEN_PATH):
        parsed=urllib.parse.urlsplit(base_url)
        if parsed.scheme!="http" or parsed.hostname!="127.0.0.1":
            raise BridgeError("MUSE_BRIDGE_URL must use http://127.0.0.1; remote bridges are blocked.")
        if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("","/"):
            raise BridgeError("MUSE_BRIDGE_URL may contain only loopback host and port.")
        self.base_url=base_url
        self.token_path=token_path
    def _token(self)->str:
        if self.token_path.is_symlink() or not self.token_path.is_file():
            raise BridgeError("Local bridge token is missing. Start tools/muse_android_bridge.py once.")
        if stat.S_IMODE(self.token_path.stat().st_mode)&0o077:
            raise BridgeError("Local bridge token permissions are too broad; chmod 600 the token file.")
        token=self.token_path.read_text(encoding="utf-8").strip()
        if len(token)<40: raise BridgeError("Local bridge token is malformed.")
        return token
    def request(self,method:str,path:str,body:dict[str,Any]|None=None)->dict[str,Any]:
        if not path.startswith("/v1/") or path.startswith("//"):
            raise BridgeError("Only fixed local bridge API paths are permitted.")
        payload=None if body is None else json.dumps(body,separators=(",",":")).encode()
        req=urllib.request.Request(self.base_url+path,data=payload,method=method,headers={
            "Authorization":"Bearer "+self._token(),
            "Content-Type":"application/json","Accept":"application/json"
        })
        try:
            with urllib.request.urlopen(req,timeout=8) as response:
                value=json.loads(response.read(256*1024).decode("utf-8"))
                if not isinstance(value,dict): raise BridgeError("Local bridge returned a non-object response.")
                return value
        except urllib.error.HTTPError as exc:
            try:
                raw=exc.read(16*1024).decode("utf-8","replace")
                detail=json.loads(raw).get("error",raw)
            except Exception: detail=str(exc)
            raise BridgeError(f"Local bridge HTTP {exc.code}: {str(detail)[:500]}") from exc
        except urllib.error.URLError as exc:
            raise BridgeError("Local Android bridge is unreachable. Start the loopback sidecar first.") from exc
        except TimeoutError as exc:
            raise BridgeError("Local Android bridge request timed out.") from exc
        except json.JSONDecodeError as exc:
            raise BridgeError("Local Android bridge returned invalid JSON.") from exc
    def health(self): return self.request("GET","/v1/health")
    def devices(self): return self.request("GET","/v1/devices")
    def packages(self,serial:str):
        if not SERIAL_RE.fullmatch(serial): raise BridgeError("Invalid Android device serial.")
        return self.request("GET","/v1/packages?serial="+urllib.parse.quote(serial,safe=""))
    def start_observer(self,serial:str,package:str,owner_authorized:bool):
        if not SERIAL_RE.fullmatch(serial): raise BridgeError("Invalid Android device serial.")
        if not PACKAGE_RE.fullmatch(package): raise BridgeError("Invalid Android package identifier.")
        if owner_authorized is not True: raise BridgeError("Explicit app ownership or written authorization is required.")
        return self.request("POST","/v1/sessions/start",{
            "serial":serial,"package":package,"ownerAuthorized":True
        })
    def session(self,session_id:str):
        if not SESSION_ID_RE.fullmatch(session_id): raise BridgeError("Invalid observer session identifier.")
        return self.request("GET","/v1/sessions/"+session_id)
    def session_log(self,session_id:str):
        if not SESSION_ID_RE.fullmatch(session_id): raise BridgeError("Invalid observer session identifier.")
        return self.request("GET","/v1/sessions/"+session_id+"/log")
    def stop_observer(self,session_id:str):
        if not SESSION_ID_RE.fullmatch(session_id): raise BridgeError("Invalid observer session identifier.")
        return self.request("POST","/v1/sessions/"+session_id+"/stop",{})

def tool(name,description,properties=None,required=None,read_only=True,destructive=False,idempotent=True):
    schema={"type":"object","properties":properties or {},"additionalProperties":False}
    if required: schema["required"]=required
    return {
        "name":name,"description":description,"inputSchema":schema,
        "annotations":{
            "readOnlyHint":read_only,"destructiveHint":destructive,
            "idempotentHint":idempotent,"openWorldHint":False
        }
    }

TOOLS=[
 tool("android_bridge_health","Read local Android/Frida bridge health."),
 tool("android_list_devices","List Android devices currently visible to local ADB. Cloud AI Studio devices are not implied."),
 tool("android_list_allowlisted_packages","List third-party test packages on a connected Android device and show the bridge allowlist.",
      {"serial":{"type":"string","minLength":1,"maxLength":128}},["serial"]),
 tool("android_start_frida_observer",
      "Start the fixed metadata-only Frida observer on an explicitly allowlisted app you own or are authorized to test. Side effect: requires Muse Code's normal human approval. No arbitrary Frida source or data extraction.",
      {"serial":{"type":"string","minLength":1,"maxLength":128},
       "package":{"type":"string","minLength":3,"maxLength":255},
       "owner_authorized":{"type":"boolean","const":True}},
      ["serial","package","owner_authorized"],read_only=False,destructive=True,idempotent=False),
 tool("android_get_frida_session","Read status of a Frida observer session.",
      {"session_id":{"type":"string","pattern":"^[a-f0-9]{16}$"}},["session_id"]),
 tool("android_get_frida_session_log","Read the last 16 KiB of the fixed observer's sanitized metadata log. The observer records app lifecycle, audio start/stop and WebView origin events only.",
      {"session_id":{"type":"string","pattern":"^[a-f0-9]{16}$"}},["session_id"]),
 tool("android_stop_frida_observer","Stop an observer session created by this bridge.",
      {"session_id":{"type":"string","pattern":"^[a-f0-9]{16}$"}},["session_id"],read_only=False,destructive=False,idempotent=True)
]

def json_text(value): return json.dumps(value,ensure_ascii=False,separators=(",",":"))

class MuseCodeAndroidMCP:
    def __init__(self,bridge=None):
        self.bridge=bridge or BridgeClient()
        self.initialized=False
    def call_tool(self,name,args):
        if not isinstance(args,dict): raise BridgeError("Tool arguments must be a JSON object.")
        if name=="android_start_frida_observer" and args.get("owner_authorized") is not True:
            raise BridgeError("Explicit app ownership or written test authorization is required.")
        calls={
          "android_bridge_health":lambda:self.bridge.health(),
          "android_list_devices":lambda:self.bridge.devices(),
          "android_list_allowlisted_packages":lambda:self.bridge.packages(str(args.get("serial",""))),
          "android_start_frida_observer":lambda:self.bridge.start_observer(
             str(args.get("serial","")),str(args.get("package","")),args.get("owner_authorized") is True),
          "android_get_frida_session":lambda:self.bridge.session(str(args.get("session_id",""))),
          "android_get_frida_session_log":lambda:self.bridge.session_log(str(args.get("session_id",""))),
          "android_stop_frida_observer":lambda:self.bridge.stop_observer(str(args.get("session_id","")))
        }
        if name not in calls: raise BridgeError("Unknown tool: "+name)
        return calls[name]()
    def handle(self,message):
        if not isinstance(message,dict) or message.get("jsonrpc")!="2.0":
            raise ValueError("Invalid JSON-RPC 2.0 message.")
        method=message.get("method")
        request_id=message.get("id")
        params=message.get("params") or {}
        if not isinstance(params,dict): params={}
        if method=="notifications/initialized":
            self.initialized=True
            return None
        if method=="notifications/cancelled":
            return None
        if method=="exit":
            return None
        if method=="ping": return {"jsonrpc":"2.0","id":request_id,"result":{}}
        if method=="initialize":
            requested=params.get("protocolVersion")
            if requested not in SUPPORTED_PROTOCOLS:
                return {"jsonrpc":"2.0","id":request_id,"error":{"code":-32602,"message":"Unsupported MCP protocol version."}}
            self.initialized=True
            return {"jsonrpc":"2.0","id":request_id,"result":{
                "protocolVersion":requested,
                "capabilities":{"tools":{"listChanged":False}},
                "serverInfo":{"name":SERVER_NAME,"version":SERVER_VERSION},
                "instructions":"Use only local ADB devices and allowlisted owned test apps. The fixed observer collects metadata only. Do not claim access to an AI Studio cloud emulator or Meta Muse internals unless a supported target is actually visible."
            }}
        if not self.initialized:
            return {"jsonrpc":"2.0","id":request_id,"error":{"code":-32002,"message":"MCP initialize must complete before requests."}}
        if method=="tools/list":
            return {"jsonrpc":"2.0","id":request_id,"result":{"tools":TOOLS}}
        if method=="tools/call":
            try:
                value=self.call_tool(str(params.get("name","")),params.get("arguments") or {})
                return {"jsonrpc":"2.0","id":request_id,"result":{
                    "content":[{"type":"text","text":json_text(value)}],
                    "isError":False,"structuredContent":value
                }}
            except BridgeError as exc:
                return {"jsonrpc":"2.0","id":request_id,"result":{
                    "content":[{"type":"text","text":str(exc)}],"isError":True
                }}
        if method=="shutdown":
            self.initialized=False
            return {"jsonrpc":"2.0","id":request_id,"result":{}}
        if request_id is None: return None
        return {"jsonrpc":"2.0","id":request_id,"error":{"code":-32601,"message":"Method not found: "+str(method)}}

def main()->int:
    server=MuseCodeAndroidMCP()
    for raw in sys.stdin.buffer:
        if len(raw)>MAX_LINE_BYTES:
            print("MCP message exceeded maximum line size.",file=sys.stderr,flush=True)
            return 2
        line=raw.strip()
        if not line: continue
        message={}
        try:
            message=json.loads(line.decode("utf-8"))
            response=server.handle(message)
            if response is not None:
                sys.stdout.write(json_text(response)+"\n")
                sys.stdout.flush()
        except Exception as exc:
            response={"jsonrpc":"2.0","id":message.get("id"),
                      "error":{"code":-32700,"message":str(exc)[:500]}}
            sys.stdout.write(json_text(response)+"\n")
            sys.stdout.flush()
    return 0

if __name__=="__main__":
    raise SystemExit(main())
