#!/usr/bin/env python3
"""rpc.py <port> <command> [json] : asks a running NEXUS and prints the answer."""
import json
import sys
import urllib.request

port, cmd = sys.argv[1], sys.argv[2]
args = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
req = urllib.request.Request(
    f"http://127.0.0.1:{port}/api/rpc",
    data=json.dumps({"cmd": cmd, "args": args}).encode(),
    headers={"content-type": "application/json"},
)
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
answer = json.loads(opener.open(req, timeout=120).read())
data = answer.get("data") if answer.get("ok") else answer
if isinstance(data, dict):
    data.pop("history", None)
print(json.dumps(data, ensure_ascii=False)[:6000])
