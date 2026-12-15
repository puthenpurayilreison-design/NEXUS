#!/usr/bin/env python3
"""NEXUS Portal (port 4175) — reconstructed r28 (the original lived in /var/tmp and was wiped).

Responsibilities (same contract as the original):
  GET  /                  → portal UI (inline styles only — safe under the sandboxed preview iframe)
  GET  /api/health        → backend probe {"cmd":"converter_list"} via the RPC bridge (read-only)
  POST /api/rpc           → {"cmd","args"} JSON bridge → http://127.0.0.1:4173/api/rpc (the nexus-host backend)
  GET  /installers/<file> → installer deliverables (safe-joined, octet-stream download)
  GET  /SHA256SUMS.txt    → checksum ledger for the release folder

Stdlib only; binds 0.0.0.0:4175; no nohup — run under start_process.
"""
from __future__ import annotations

import html
import json
import os
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("NEXUS_PORTAL_PORT", "4175"))
BACKEND_RPC = os.environ.get("NEXUS_BACKEND_RPC", "http://127.0.0.1:4173/api/rpc")
INSTALLERS_DIR = os.environ.get("NEXUS_INSTALLERS_DIR", "/home/user/NEXUS/installers")
BACKEND_TIMEOUT = 30

PORTAL_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NEXUS Portal</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    background:
      radial-gradient(ellipse 85% 60% at 75% 18%, rgba(16,78,184,0.38) 0%, transparent 70%),
      radial-gradient(ellipse 70% 55% at 15% 85%, rgba(8,38,102,0.42) 0%, transparent 72%),
      linear-gradient(135deg, #020816 0%, #05132e 55%, #071e46 100%);
    color: #eef3ff; min-height: 100vh; padding: 28px 20px 48px;
  }
  .wrap { max-width: 980px; margin: 0 auto; display: grid; gap: 18px; }
  header { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .logo {
    width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center;
    background: linear-gradient(135deg, #1663d8, #6f9bff);
    box-shadow: 0 4px 18px rgba(64,120,255,0.45); font-weight: 800; font-size: 20px;
  }
  h1 { font-size: 20px; letter-spacing: 0.4px; }
  h1 span { color: #9db9ff; font-weight: 500; font-size: 13px; display: block; }
  .pill {
    margin-left: auto; display: inline-flex; align-items: center; gap: 7px;
    padding: 6px 13px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
    border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.06);
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; }
  .pill.ok .dot { background: #34d399; box-shadow: 0 0 8px rgba(52,211,153,0.8); }
  .pill.bad .dot { background: #f87171; box-shadow: 0 0 8px rgba(248,113,113,0.8); }
  .card {
    border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 18px;
    background: rgba(6,16,38,0.55); backdrop-filter: blur(14px);
    box-shadow: 0 8px 28px rgba(1,6,20,0.45);
  }
  .card h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 1.2px; color: #9db9ff; margin-bottom: 12px; }
  .btn {
    display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
    padding: 10px 18px; border-radius: 12px; font-weight: 700; font-size: 14px;
    color: #fff; text-decoration: none; border: 1px solid rgba(255,255,255,0.2);
    background: linear-gradient(100deg, #1663d8, #2f7bff 60%, #7ea2ff);
    box-shadow: 0 4px 16px rgba(47,123,255,0.4); transition: transform .15s ease, filter .15s ease;
  }
  .btn:hover { transform: translateY(-1px); filter: brightness(1.07); }
  .btn.ghost { background: rgba(255,255,255,0.07); box-shadow: none; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  td { padding: 8px 6px; border-top: 1px solid rgba(255,255,255,0.07); }
  td:first-child { font-weight: 600; }
  td.sz { color: #93a7d6; font-variant-numeric: tabular-nums; white-space: nowrap; }
  a.dl { color: #8fc1ff; text-decoration: none; font-weight: 600; }
  a.dl:hover { text-decoration: underline; }
  .sha { color: #6e82b4; font-family: ui-monospace, monospace; font-size: 10.5px; word-break: break-all; margin-top: 2px; }
  .rpc { display: grid; gap: 10px; }
  .rpc textarea {
    width: 100%; min-height: 74px; resize: vertical; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16);
    background: rgba(2,8,24,0.6); color: #dfe8ff; padding: 10px 12px; font: 12.5px ui-monospace, monospace; outline: none;
  }
  .rpc textarea:focus { border-color: rgba(111,155,255,0.65); }
  .rpc button.send {
    justify-self: start; cursor: pointer; padding: 9px 16px; border-radius: 10px; font-weight: 700; font-size: 13px;
    color: #04122e; border: none; background: linear-gradient(100deg, #ffd479, #f0b74a);
    box-shadow: 0 3px 12px rgba(240,183,74,0.35);
  }
  pre.out {
    background: rgba(2,8,24,0.75); border: 1px solid rgba(255,255,255,0.1); border-radius: 10px;
    padding: 12px; font: 12px ui-monospace, monospace; color: #a8f0c6; max-height: 260px; overflow: auto; white-space: pre-wrap;
  }
  pre.out.err { color: #ffb4b4; }
  .muted { color: #93a7d6; font-size: 12px; line-height: 1.55; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="logo">N</div>
    <h1>NEXUS Portal <span>installer &amp; RPC bridge — r28 preview</span></h1>
    <div class="pill" id="status"><span class="dot"></span><span id="statusText">checking backend…</span></div>
  </header>

  <div class="card">
    <h2>App Preview</h2>
    <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
      <a class="btn" id="appLink" href="#" target="_blank" rel="noopener">Desktop App — porta 4173 ↗</a>
      <span class="muted">Shell desktop NEXUS (sidebar): backend r28 + NexusSlider + MediaTransport.</span>
    </div>
  </div>

  <div class="card">
    <h2>Release Deliverables — cartella releases</h2>
    <table>
      {INSTALLER_ROWS}
    </table>
    <p class="muted" style="margin-top:10px;">Ledger: <a class="dl" href="/SHA256SUMS.txt">SHA256SUMS.txt</a> — verifica con <code>sha256sum -c</code>.</p>
  </div>

  <div class="card">
    <h2>RPC Bridge — {"cmd", "args"} → backend 4173</h2>
    <div class="rpc">
      <textarea id="payload">{"cmd": "converter_list", "args": {}}</textarea>
      <button class="send" onclick="sendRpc()">Send RPC</button>
      <pre class="out" id="rpcOut">// output</pre>
    </div>
  </div>

  <div class="card">
    <h2>Endpoint</h2>
    <p class="muted">
      <code>POST /api/rpc</code> body <code>{"{"}"cmd": string, "args": object{"}"}</code> → proxied to nexus-host on 4173.<br>
      <code>GET /api/health</code> → read-only backend probe. · <code>GET /installers/&lt;file&gt;</code> → download.
    </p>
  </div>
</div>

<script>
  const host = location.hostname;               // e.g. 4175-<sandbox>.e2b.app or localhost
  const appUrl = location.protocol + '//' + host.replace(/^4175-/, '4173-') + (location.port === '4175' ? ':4173' : '');
  // e2b preview: hostname already encodes the port (4175-…); swap prefix to 4173-.
  const a = document.getElementById('appLink');
  if (host.startsWith('4175-')) { a.href = location.protocol + '//' + '4173-' + host.slice(5); }
  else { a.href = location.protocol + '//' + location.hostname + ':4173'; }

  fetch('/api/health').then(r => r.json()).then(d => {
    const st = document.getElementById('status');
    const tx = document.getElementById('statusText');
    if (d && d.ok) { st.classList.add('ok'); tx.textContent = 'backend NEXUS: online (4173)'; }
    else { st.classList.add('bad'); tx.textContent = 'backend NEXUS: error'; }
  }).catch(() => {
    const st = document.getElementById('status');
    st.classList.add('bad'); document.getElementById('statusText').textContent = 'backend NEXUS: offline';
  });

  async function sendRpc() {
    const out = document.getElementById('rpcOut');
    let body;
    try { body = JSON.stringify(JSON.parse(document.getElementById('payload').value)); }
    catch (e) { out.className = 'out err'; out.textContent = '// payload JSON non valido: ' + e.message; return; }
    out.className = 'out'; out.textContent = '…';
    try {
      const res = await fetch('/api/rpc', { method: 'POST', headers: {'Content-Type': 'application/json'}, body });
      const text = await res.text();
      try { out.textContent = JSON.stringify(JSON.parse(text), null, 2); }
      catch { out.textContent = text || '(empty response)'; }
      if (!res.ok) out.className = 'out err';
    } catch (e) { out.className = 'out err'; out.textContent = '// bridge error: ' + e.message; }
  }
</script>
</body>
</html>
"""


def render_portal() -> str:
    rows = []
    try:
        entries = sorted(
            (n for n in os.listdir(INSTALLERS_DIR) if n.endswith((".exe", ".zip"))),
            key=lambda n: os.path.getmtime(os.path.join(INSTALLERS_DIR, n)),
            reverse=True,
        )
        for name in entries:
            path = os.path.join(INSTALLERS_DIR, name)
            size = os.path.getsize(path)
            size_s = f"{size/1_000_000:.2f} MB" if size > 1_000_000 else f"{size/1000:.0f} KB"
            sha = _sha_for(name)
            rows.append(
                "<tr>"
                f"<td>{html.escape(name)}<div class='sha'>{html.escape(sha)}</div></td>"
                f"<td class='sz'>{size_s}</td>"
                f"<td class='sz'><a class='dl' href='/installers/{html.escape(name)}'>download ⤓</a></td>"
                "</tr>"
            )
    except FileNotFoundError:
        rows.append("<tr><td colspan='3'>installers dir non trovata</td></tr>")
    return PORTAL_HTML.replace("{INSTALLER_ROWS}", "\n".join(rows))


def _sha_for(name: str) -> str:
    sums = os.path.join(INSTALLERS_DIR, "SHA256SUMS.txt")
    try:
        with open(sums, "r", encoding="utf-8") as fh:
            for line in fh:
                parts = line.split(maxsplit=1)
                if len(parts) == 2 and parts[1].strip() == name:
                    return parts[0]
    except OSError:
        pass
    return "sha256 non registrato"


def proxy_rpc(body: bytes) -> tuple[int, str]:
    req = urllib.request.Request(
        BACKEND_RPC,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=BACKEND_TIMEOUT) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")
    except Exception as e:  # backend down / timeout
        return 502, json.dumps({"ok": False, "error": {"code": "BRIDGE_ERROR", "message": str(e)}})


class Handler(BaseHTTPRequestHandler):
    server_version = "NEXUSPortal/28"

    # -- GET ---------------------------------------------------------------
    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            body = render_portal().encode("utf-8")
            self._send(200, body, "text/html; charset=utf-8")
        elif path == "/api/health":
            code, payload = proxy_rpc(
                json.dumps({"cmd": "converter_list", "args": {}}).encode()
            )
            try:
                data = json.loads(payload)
                ok = code == 200 and bool(data.get("ok"))
            except json.JSONDecodeError:
                ok = False
            out = json.dumps({"ok": ok, "backend_code": code}).encode()
            self._send(200 if ok else 502, out, "application/json")
        elif path == "/SHA256SUMS.txt":
            self._safe_send_file(os.path.join(INSTALLERS_DIR, "SHA256SUMS.txt"), "text/plain; charset=utf-8")
        elif path.startswith("/installers/"):
            name = os.path.basename(path[len("/installers/"):])
            self._safe_send_file(
                os.path.join(INSTALLERS_DIR, name),
                "application/octet-stream",
                download_name=name,
            )
        else:
            self._send(404, b"not found", "text/plain")

    # -- HEAD: header-only probe (curl -I) ----------------------------------
    def do_HEAD(self) -> None:
        self._head_only = True
        try:
            self.do_GET()
        finally:
            self._head_only = False

    # -- POST: the RPC bridge ---------------------------------------------
    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/api/rpc":
            self._send(404, b"not found", "text/plain")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length else b"{}"
            json.loads(raw)  # validate it is JSON before forwarding
        except (ValueError, json.JSONDecodeError):
            self._send(
                400,
                json.dumps({"ok": False, "error": {"code": "BAD_JSON", "message": "invalid JSON body"}}).encode(),
                "application/json",
            )
            return
        code, payload = proxy_rpc(raw)
        self._send(code, payload.encode("utf-8"), "application/json")

    # -- helpers -----------------------------------------------------------
    def _safe_send_file(self, path: str, ctype: str, download_name: str | None = None) -> None:
        base = os.path.realpath(INSTALLERS_DIR)
        target = os.path.realpath(path)
        if not target.startswith(base + os.sep) and target != base:
            self._send(403, b"forbidden", "text/plain")
            return
        try:
            with open(target, "rb") as fh:
                data = fh.read()
        except OSError:
            self._send(404, b"file not found", "text/plain")
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if download_name:
            self.send_header("Content-Disposition", f"attachment; filename=\"{download_name}\"")
        self.end_headers()
        if not getattr(self, "_head_only", False):
            self.wfile.write(data)

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not getattr(self, "_head_only", False):
            self.wfile.write(body)

    def log_message(self, fmt: str, *args) -> None:  # one-line access log to stdout
        print(f"[portal] {self.address_string()} {fmt % args}", flush=True)


if __name__ == "__main__":
    print(f"NEXUS Portal listening on 0.0.0.0:{PORT} → backend {BACKEND_RPC}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
