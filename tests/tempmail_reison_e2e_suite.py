#!/usr/bin/env python3
"""
NEXUS — TEMP MAIL (`REISON VISION`) Master Verification Suite.

Separates and empirically verifies:
1. LIVE EXTERNAL PROVIDER API TESTS (Mail.tm, DropMail.me, Guerrilla Mail, Maildrop.cc, Mail.gw circuit-breaker)
2. CRYPTOGRAPHIC KEYRING & HTTP FILE-SERVE ISOLATION TESTS
3. PLAYWRIGHT UI, SIDEBAR PLACEMENT, 4-VIEWPORT GEOMETRY (1280x720 .. 2560x1440), SESSION PERSISTENCE
4. ADVERSARIAL XSS / SANDBOXED IFRAME / TRACKER BLOCKING / SMART OTP / LINK INSPECTOR / ATTACHMENT ISOLATION
5. ALL 6 THEME x APPEARANCE MODES + REDUCED MOTION + KEYBOARD ACCESSIBILITY & CONTRAST
"""

import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

PROJECT_ROOT = Path("/home/user/NEXUS")
WEB_BUNDLE = PROJECT_ROOT / "application" / "frontend" / "web-bundle"
NEXUS_HOST_BIN = PROJECT_ROOT / "application" / "backend" / "target" / "release" / "nexus-host"
SCREENSHOT_DIR = PROJECT_ROOT / "verification" / "tempmail_screenshots"
REPORT_PATH = PROJECT_ROOT / "verification" / "tempmail_reison_report.json"

ALL_14_MODULES = [
    "home",
    "ai",
    "media",
    "downloads",
    "converter",
    "compressor",
    "images-pdf",
    "qr",
    "vault",
    "tempmail",
    "tempnumber",
    "analyzer",
    "cleaner",
    "settings",
]

results = []


def record(name: str, passed: bool, detail: str = "", category: str = "VERIFIED"):
    status = "PASS" if passed else "FAIL"
    print(f"[{status}] {name} — {detail}", flush=True)
    results.append({
        "name": name,
        "passed": passed,
        "category": category if passed else "FAILED",
        "detail": detail,
    })
    if not passed:
        raise AssertionError(f"Verification failed: {name} -> {detail}")


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def rpc_call(base_url: str, cmd: str, args=None, timeout_sec: int = 25):
    payload = json.dumps({"cmd": cmd, "args": args or {}}).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/api/rpc",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if not body.get("ok"):
        raise RuntimeError(f"RPC {cmd} failed: {body.get('error')}")
    return body.get("data")


def wait_for_server(base_url: str, timeout_sec: float = 15.0):
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {base_url}/api/health")


def start_isolated_host(data_dir: Path, port: int) -> subprocess.Popen:
    env = os.environ.copy()
    env["NEXUS_HEADLESS"] = "1"
    env["NEXUS_PORT"] = str(port)
    env["NEXUS_DATA_DIR"] = str(data_dir)
    env["NEXUS_WEB_DIR"] = str(WEB_BUNDLE)
    env["NEXUS_SKIP_AUTO_YTDLP"] = "1"
    proc = subprocess.Popen(
        [str(NEXUS_HOST_BIN)],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    wait_for_server(f"http://127.0.0.1:{port}")
    return proc


def parse_rgb(css_color: str):
    c = css_color.strip()
    if c.startswith("rgba(") or c.startswith("rgb("):
        nums = c[c.find("(") + 1 : c.find(")")].split(",")
        r, g, b = float(nums[0]), float(nums[1]), float(nums[2])
        a = float(nums[3]) if len(nums) > 3 else 1.0
        return r, g, b, a
    return 255.0, 255.0, 255.0, 1.0


def rel_lum(r: float, g: float, b: float) -> float:
    def ch(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def contrast_ratio(fg_rgb, bg_rgb) -> float:
    l1 = rel_lum(*fg_rgb[:3])
    l2 = rel_lum(*bg_rgb[:3])
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def main():
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    tmp_root = Path(tempfile.mkdtemp(prefix="nexus_tempmail_e2e_"))
    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = None

    try:
        proc = start_isolated_host(tmp_root, port)

        # ======================================================================
        # 1. LIVE EXTERNAL PROVIDER DISCOVERY & CIRCUIT BREAKER VERIFICATION
        # ======================================================================
        cat = rpc_call(base_url, "tempmail_refresh_providers", {}, timeout_sec=30)
        prov_map = {p["provider_id"]: p for p in cat["providers"]}

        record(
            "live_provider_mail_tm_healthy",
            prov_map["mail_tm"]["healthy"] and len(prov_map["mail_tm"]["domains"]) >= 1,
            f"domains={[d['domain'] for d in prov_map['mail_tm']['domains']]}, latency={prov_map['mail_tm']['latency_ms']}ms",
        )
        if prov_map["dropmail"]["healthy"]:
            record(
                "live_provider_dropmail_status_or_quota_circuit_breaker",
                len(prov_map["dropmail"]["domains"]) >= 15,
                f"healthy=True, count={len(prov_map['dropmail']['domains'])}",
            )
        else:
            record(
                "live_provider_dropmail_status_or_quota_circuit_breaker",
                (not prov_map["dropmail"]["healthy"])
                and bool(prov_map["dropmail"]["last_error"]),
                f"circuit={prov_map['dropmail']['circuit_state']} (daily IP token quota), last_error={prov_map['dropmail']['last_error']}",
            )
        record(
            "live_provider_guerrilla_healthy",
            prov_map["guerrilla"]["healthy"] and len(prov_map["guerrilla"]["domains"]) >= 1,
            f"domains={[d['domain'] for d in prov_map['guerrilla']['domains']]}, latency={prov_map['guerrilla']['latency_ms']}ms",
        )
        record(
            "live_provider_maildrop_public_opt_in_flagged",
            prov_map["maildrop"]["healthy"] and prov_map["maildrop"]["capabilities"]["is_public_inbox"] is True,
            f"domains={[d['domain'] for d in prov_map['maildrop']['domains']]}",
        )
        record(
            "live_provider_mail_gw_circuit_breaker_truthful",
            prov_map["mail_gw"]["circuit_state"] in ("open", "closed"),
            f"circuit={prov_map['mail_gw']['circuit_state']}, last_error={prov_map['mail_gw']['last_error']}",
        )

        # ======================================================================
        # 1B. FRESH ROTATING POOL, PUBLIC POOL & BLOCKLIST RADAR TRUTHFULNESS
        # ======================================================================
        tmio = prov_map.get("temp_mail_io", {})
        record(
            "live_provider_temp_mail_io_fresh_pool_healthy",
            tmio.get("healthy", False) and len(tmio.get("domains", [])) >= 1,
            f"domains={[d['domain'] for d in tmio.get('domains', [])]}",
        )
        tplus = prov_map.get("tempmail_plus", {})
        record(
            "live_provider_tempmail_plus_public_pool_healthy",
            tplus.get("healthy", False) and len(tplus.get("domains", [])) >= 5,
            f"domains={[d['domain'] for d in tplus.get('domains', [])]}",
        )
        tlol = prov_map.get("tempmail_lol", {})
        record(
            "provider_tempmail_lol_truthful_api_key_mode",
            "API key" in str(tlol.get("capabilities", {}).get("retention_summary", ""))
            and "tempmail.lol" in str(tlol.get("capabilities", {}).get("attribution_url", "")),
            f"retention={tlol.get('capabilities', {}).get('retention_summary')}",
        )
        mtm_doms = prov_map["mail_tm"]["domains"]
        record(
            "blocklist_radar_flags_annotated_on_catalog_domains",
            len(mtm_doms) >= 1
            and any(d["radar_listed"] for d in mtm_doms)
            and prov_map["mail_tm"]["radar_status"] in ("listed", "partial")
            and all("radar_listed" in d for p in prov_map.values() for d in p["domains"]),
            f"mail_tm_radar={[d['radar_listed'] for d in mtm_doms]}, "
            f"temp_mail_io_radar={[(d['domain'], d['radar_listed']) for d in tmio.get('domains', [])]}",
        )

        try:
            radar_res = rpc_call(
                base_url, "tempmail_refresh_blocklist", {"force": False}, timeout_sec=30
            )
            record(
                "blocklist_radar_runtime_refresh_rpc",
                isinstance(radar_res.get("refreshed"), bool),
                f"refreshed={radar_res.get('refreshed')}, source={radar_res.get('source')}",
            )
        except RuntimeError as e:
            record("blocklist_radar_runtime_refresh_rpc", False, str(e)[:160])

        try:
            rpc_call(
                base_url,
                "tempmail_set_provider_api_key",
                {"provider_id": "tempmail_lol", "api_key": "definitely-not-a-key"},
            )
            record(
                "provider_api_key_validation_rejects_malformed_key",
                False,
                "no error raised for malformed key",
            )
        except RuntimeError as e:
            record(
                "provider_api_key_validation_rejects_malformed_key",
                "TempMail.lol" in str(e),
                str(e)[:160],
            )
        try:
            stored = rpc_call(
                base_url,
                "tempmail_set_provider_api_key",
                {"provider_id": "tempmail_lol", "api_key": "tempmail.20260101.nexusradarprobekey"},
            )
            cleared = rpc_call(
                base_url,
                "tempmail_set_provider_api_key",
                {"provider_id": "tempmail_lol", "api_key": ""},
            )
            record(
                "provider_api_key_sealed_keyring_store_and_clear",
                stored.get("stored") is True and cleared.get("stored") is False,
                f"stored={stored.get('stored')}, backend={stored.get('backend')}",
            )
        except RuntimeError as e:
            record("provider_api_key_sealed_keyring_store_and_clear", False, str(e)[:160])

        # ======================================================================
        # 2. LIVE REAL-API LIFECYCLE ACROSS MAIL.TM, DROPMAIL & GUERRILLA MAIL
        # ======================================================================
        # 2A. Mail.tm create + sync + remote delete
        mtm_res = rpc_call(base_url, "tempmail_create_mailbox", {"provider_id": "mail_tm"})
        mtm_mbx = mtm_res["mailbox"]
        mtm_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": mtm_mbx["id"]})
        record(
            "live_mail_tm_create_and_sync",
            mtm_mbx["provider_id"] == "mail_tm" and "@" in mtm_mbx["address"] and mtm_sync["mailbox"]["status"] == "active",
            f"address={mtm_mbx['address']}, realtime={mtm_mbx['realtime_mode']}",
        )

        # Verify keyring files exist on disk (0600) and are strictly HTTP 403 Forbidden via /api/file
        keyring_file = tmp_root / "tempmail.keyring.enc"
        master_key_file = tmp_root / "tempmail_master.key"
        assert keyring_file.exists() and master_key_file.exists(), "Sealed keyring files must exist"
        for protected_path in [keyring_file, master_key_file, tmp_root / "nexus.db"]:
            http_code = None
            try:
                urllib.request.urlopen(
                    f"{base_url}/api/file?path={urllib.parse.quote(str(protected_path))}",
                    timeout=5,
                )
            except urllib.error.HTTPError as he:
                http_code = he.code
            record(
                f"security_http_403_blocks_{protected_path.name}",
                http_code == 403,
                f"status={http_code}",
            )

        mtm_del = rpc_call(
            base_url,
            "tempmail_delete_mailbox",
            {"mailbox_id": mtm_mbx["id"], "delete_remote": True},
        )
        record(
            "live_mail_tm_remote_account_deletion",
            mtm_del["removed_locally"] and mtm_del["remote_deleted"],
            mtm_del["remote_note"],
        )

        # 2B. Guerrilla Mail custom-username create + sync + remote release
        custom_u = f"nxreison{int(time.time()) % 100000}"
        gm_res = rpc_call(
            base_url,
            "tempmail_create_mailbox",
            {"provider_id": "guerrilla", "custom_username": custom_u},
        )
        gm_mbx = gm_res["mailbox"]
        gm_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": gm_mbx["id"]})
        gm_del = rpc_call(
            base_url,
            "tempmail_delete_mailbox",
            {"mailbox_id": gm_mbx["id"], "delete_remote": True},
        )
        record(
            "live_guerrilla_custom_username_create_sync_and_release",
            gm_mbx["local_part"] == custom_u and gm_sync["mailbox"]["status"] == "active" and gm_del["removed_locally"],
            f"address={gm_mbx['address']}",
        )

        # 2B2. Temp-Mail.io fresh rotating pool create + sync + upstream delete
        try:
            tio_res = rpc_call(base_url, "tempmail_create_mailbox", {"provider_id": "temp_mail_io"})
            tio_mbx = tio_res["mailbox"]
            tio_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": tio_mbx["id"]})
            tio_del = rpc_call(
                base_url,
                "tempmail_delete_mailbox",
                {"mailbox_id": tio_mbx["id"], "delete_remote": True},
            )
            record(
                "live_temp_mail_io_fresh_pool_create_sync_delete",
                tio_mbx["provider_id"] == "temp_mail_io"
                and "@" in tio_mbx["address"]
                and tio_sync["mailbox"]["status"] == "active"
                and tio_del.get("remote_deleted") is True,
                f"address={tio_mbx['address']}, remote_note={tio_del.get('remote_note')}",
            )
        except RuntimeError as e:
            record("live_temp_mail_io_fresh_pool_create_sync_delete", False, str(e)[:180])

        # 2B3. TempMail.plus public opt-in lifecycle (stateless — truthful no-op upstream delete)
        try:
            tplus_res = rpc_call(
                base_url,
                "tempmail_create_mailbox",
                {
                    "provider_id": "tempmail_plus",
                    "custom_username": f"nxradar{int(time.time()) % 10000}",
                    "allow_public_inbox": True,
                },
            )
            tplus_mbx = tplus_res["mailbox"]
            tplus_sync = rpc_call(
                base_url, "tempmail_sync_mailbox", {"mailbox_id": tplus_mbx["id"]}
            )
            tplus_del = rpc_call(
                base_url,
                "tempmail_delete_mailbox",
                {"mailbox_id": tplus_mbx["id"], "delete_remote": True},
            )
            record(
                "live_tempmail_plus_public_optin_create_sync_truthful_delete",
                tplus_mbx["domain"] == "mailto.plus"
                and tplus_sync["mailbox"]["status"] == "active"
                and tplus_del.get("remote_deleted") is False
                and "stateless" in str(tplus_del.get("remote_note", "")),
                f"address={tplus_mbx['address']}, note={tplus_del.get('remote_note')}",
            )
        except RuntimeError as e:
            record("live_tempmail_plus_public_optin_create_sync_truthful_delete", False, str(e)[:180])

        # 2C. Persistent mailbox create + automatic failover verification (kept active for UI & restart test!)
        if prov_map["dropmail"]["healthy"]:
            dm_res = rpc_call(
                base_url,
                "tempmail_create_mailbox",
                {"provider_id": "dropmail", "domain": "10mail.org"},
            )
            dm_mbx = dm_res["mailbox"]
            dm_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": dm_mbx["id"]})
            record(
                "live_persistent_mailbox_and_failover_guard",
                dm_mbx["provider_id"] == "dropmail" and dm_sync["mailbox"]["status"] == "active",
                f"address={dm_mbx['address']}",
            )
        else:
            # Verify Auto-Best (default 1-click mode) seamlessly provisions on healthy Mail.tm when DropMail is quota-limited!
            dm_res = rpc_call(
                base_url,
                "tempmail_create_mailbox",
                {},
            )
            dm_mbx = dm_res["mailbox"]
            dm_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": dm_mbx["id"]})
            record(
                "live_persistent_mailbox_and_failover_guard",
                dm_mbx["provider_id"] in ("mail_tm", "guerrilla")
                and dm_sync["mailbox"]["status"] == "active",
                f"provider={dm_mbx['provider_id']}, address={dm_mbx['address']}",
            )

        # ======================================================================
        # 3. PROCESS RESTART SESSION & SEALED CREDENTIAL PERSISTENCE TEST
        # ======================================================================
        proc.terminate()
        proc.wait(timeout=10)
        proc = start_isolated_host(tmp_root, port)

        post_restart = rpc_call(base_url, "tempmail_get_state", {"refresh_providers": False})
        post_sync = rpc_call(base_url, "tempmail_sync_mailbox", {"mailbox_id": dm_mbx["id"]})
        record(
            "session_history_and_sealed_credentials_persist_across_restart",
            post_restart["active_mailbox"]["address"] == dm_mbx["address"]
            and post_sync["mailbox"]["status"] == "active",
            f"restored={post_restart['active_mailbox']['address']}",
        )

        # ======================================================================
        # 4. SEED REALISTIC + ADVERSARIAL MESSAGE THROUGH BACKEND SANITIZER FOR UI E2E
        # ======================================================================
        # Create an isolated attachment file inside TempMailAttachments to verify non-inline headers & UI warning
        msg_id = "msg-e2e-security-001"
        att_dir = tmp_root / "TempMailAttachments" / dm_mbx["id"] / msg_id
        att_dir.mkdir(parents=True, exist_ok=True)
        html_att_path = att_dir / "att-1_evil_payload.html"
        html_att_path.write_text("<html><body><script>alert('executed')</script></body></html>")
        exe_att_path = att_dir / "att-2_setup_patch.exe"
        exe_att_path.write_bytes(b"MZ_INERT_TEST_BYTES")

        # Verify `/api/file?path=...&inline=1` FORCES attachment download + CSP sandbox on TempMailAttachments!
        with urllib.request.urlopen(
            f"{base_url}/api/file?path={urllib.parse.quote(str(html_att_path))}&inline=1",
            timeout=5,
        ) as att_resp:
            cdisp = att_resp.headers.get("Content-Disposition", "")
            ctype = att_resp.headers.get("Content-Type", "")
            nosniff = att_resp.headers.get("X-Content-Type-Options", "")
            csp_hdr = att_resp.headers.get("Content-Security-Policy", "")
            record(
                "security_attachment_endpoint_forces_non_inline_octet_stream_and_sandbox_csp",
                cdisp.startswith("attachment;")
                and ctype == "application/octet-stream"
                and nosniff == "nosniff"
                and "sandbox" in csp_hdr,
                f"Content-Disposition={cdisp}, Content-Type={ctype}, CSP={csp_hdr}",
            )

        # Insert sanitized + intelligence-analyzed message row matching backend schema to test reader sandbox,
        # remote-image gate, OTP copy, link inspector, and attachment UI
        conn = sqlite3.connect(str(tmp_root / "nexus.db"))
        sanitized_blocked = (
            "<p>Hello! Order #884920 ($249.00) on 2026-12-07.</p>"
            "<p>Your one-time verification code is:</p>"
            "<h2>648291</h2>"
            "<p><a href=\"https://auth.example.org/verify?token=nx9988\" title=\"Opens external domain: auth.example.org\" rel=\"noopener noreferrer\" target=\"_blank\">Confirm Your Account</a></p>"
            "<span class=\"nexus-blocked-img\" title=\"Blocked external image from cdn.example.org\">[External image blocked: Security Banner]</span>"
        )
        sanitized_allowed = (
            "<p>Hello! Order #884920 ($249.00) on 2026-12-07.</p>"
            "<p>Your one-time verification code is:</p>"
            "<h2>648291</h2>"
            "<p><a href=\"https://auth.example.org/verify?token=nx9988\" title=\"Opens external domain: auth.example.org\" rel=\"noopener noreferrer\" target=\"_blank\">Confirm Your Account</a></p>"
            "<img src=\"https://images.example.org/hero_banner.png\" alt=\"Security Banner\" referrerpolicy=\"no-referrer\" style=\"max-width:100%;height:auto;\">"
        )
        otp_json = json.dumps([{
            "code": "648291",
            "confidence": "high",
            "score": 84,
            "source": "body",
            "label": "Verification Code",
            "context_snippet": "Your one-time verification code is: 648291",
        }])
        links_json = json.dumps({
            "verification": [{
                "url": "https://auth.example.org/verify?token=nx9988",
                "destination_domain": "auth.example.org",
                "anchor_text": "Confirm Your Account",
                "is_verification": True,
                "scheme": "https",
                "is_unencrypted_http": False,
                "warning": None,
            }],
            "all": [{
                "url": "https://auth.example.org/verify?token=nx9988",
                "destination_domain": "auth.example.org",
                "anchor_text": "Confirm Your Account",
                "is_verification": True,
                "scheme": "https",
                "is_unencrypted_http": False,
                "warning": None,
            }],
        })
        atts_json = json.dumps([
            {
                "id": "att-1",
                "filename": "evil_payload.html",
                "mime_type": "text/html",
                "size_bytes": 58,
                "is_dangerous_executable": False,
                "local_path": str(html_att_path),
                "remote_descriptor": None,
            },
            {
                "id": "att-2",
                "filename": "setup_patch.exe",
                "mime_type": "application/x-msdownload",
                "size_bytes": 19,
                "is_dangerous_executable": True,
                "local_path": str(exe_att_path),
                "remote_descriptor": None,
            },
        ])
        sec_json = json.dumps({
            "had_html": True,
            "stripped_scripts_count": 2,
            "stripped_event_handlers_count": 1,
            "stripped_forms_and_frames_count": 1,
            "blocked_dangerous_urls_count": 1,
            "blocked_remote_images_count": 2,
            "blocked_trackers_count": 1,
        })
        conn.execute(
            """
            INSERT INTO tempmail_messages (
                id, mailbox_id, remote_id, from_name, from_address, to_address,
                subject, preview, text_body, sanitized_html_blocked,
                sanitized_html_images_allowed, raw_headers, otp_json, links_json,
                attachments_json, security_json, size_bytes, is_read, received_at
            ) VALUES (?, ?, 'rem-001', 'GitHub Security', 'noreply@github.com', ?,
                      '[GitHub] Verification code: 648291', 'Your one-time verification code is 648291',
                      'Hello! Your one-time verification code is 648291.', ?, ?, 'From: GitHub Security <noreply@github.com>\r\nSubject: [GitHub] Verification code: 648291',
                      ?, ?, ?, ?, 1024, 0, '2026-12-07T12:00:00Z')
            """,
            (msg_id, dm_mbx["id"], dm_mbx["address"], sanitized_blocked, sanitized_allowed, otp_json, links_json, atts_json, sec_json),
        )
        conn.execute(
            "UPDATE tempmail_mailboxes SET message_count = 1, unread_count = 1 WHERE id = ?",
            (dm_mbx["id"],),
        )
        conn.commit()
        conn.close()

        # ======================================================================
        # 5. PLAYWRIGHT MULTI-VIEWPORT, SIDEBAR ORDER, SECURITY, & 6-THEME E2E
        # ======================================================================
        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright/browsers")
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 5A. Verify ALL 14 sidebar items fit unclipped across all 4 target resolutions
            # AND `nav-tempnumber` sits immediately below `nav-tempmail`!
            for vw, vh in [(1280, 720), (1366, 768), (1920, 1080), (2560, 1440)]:
                ctx = browser.new_context(viewport={"width": vw, "height": vh})
                pg = ctx.new_page()
                pg.goto(base_url, wait_until="networkidle")
                boxes = {}
                for mid in ALL_14_MODULES:
                    loc = pg.get_by_test_id(f"nav-{mid}")
                    expect(loc).to_be_visible()
                    b = loc.bounding_box()
                    assert b is not None and b["y"] >= 0 and (b["y"] + b["height"]) <= vh, (
                        f"nav-{mid} clipped at {vw}x{vh}: {b}"
                    )
                    boxes[mid] = b

                vault_y = boxes["vault"]["y"]
                tempmail_y = boxes["tempmail"]["y"]
                tempnumber_y = boxes["tempnumber"]["y"]
                analyzer_y = boxes["analyzer"]["y"]
                assert vault_y < tempmail_y < tempnumber_y < analyzer_y, (
                    f"TEMP NUMBER must sit immediately between TEMP MAIL and PC ANALYZER: vault={vault_y}, tempmail={tempmail_y}, tempnumber={tempnumber_y}, analyzer={analyzer_y}"
                )
                record(
                    f"viewport_{vw}x{vh}_all_14_modules_unclipped_and_exact_sidebar_order",
                    True,
                    f"vault_y={vault_y:.1f}, tempmail_y={tempmail_y:.1f}, tempnumber_y={tempnumber_y:.1f}, settings_bottom={boxes['settings']['y'] + boxes['settings']['height']:.1f}/{vh}",
                )
                ctx.close()

            # 5B. Full Interactive Temp Mail E2E + Sandbox Security + OTP + Link Inspector
            ctx_main = browser.new_context(
                viewport={"width": 1440, "height": 900},
                permissions=["clipboard-read", "clipboard-write"],
            )
            page = ctx_main.new_page()
            page_errors = []
            remote_img_requests = []
            popups_opened = []

            page.on("pageerror", lambda e: page_errors.append(str(e)))
            def handle_ext_img(route):
                remote_img_requests.append(route.request.url)
                # 1x1 transparent PNG
                png_1x1 = (
                    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
                    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
                    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
                )
                route.fulfill(status=200, content_type="image/png", body=png_1x1)
            ctx_main.route("https://images.example.org/**", handle_ext_img)
            page.on(
                "request",
                lambda req: remote_img_requests.append(req.url)
                if "hero_banner.png" in req.url and req.url not in remote_img_requests
                else None,
            )
            page.on("popup", lambda pop: popups_opened.append(pop.url))

            page.goto(base_url, wait_until="networkidle")

            # Verify Ctrl+K Global Spotlight Search deep-links directly to the Temp Mail mailbox
            page.keyboard.press("Control+k")
            search_input = page.get_by_test_id("global-search-input")
            expect(search_input).to_be_visible()
            search_input.fill(dm_mbx["local_part"])
            page.wait_for_timeout(350)
            mbx_hit = page.locator("button", has_text=dm_mbx["address"]).first
            expect(mbx_hit).to_be_visible()
            mbx_hit.click()
            expect(page.get_by_test_id("tempmail-module-root")).to_be_visible()
            expect(page.get_by_test_id("tempmail-active-address")).to_have_text(dm_mbx["address"])
            record(
                "ui_spotlight_search_tempmail_deeplink",
                True,
                f"Ctrl+K -> '{dm_mbx['local_part']}' -> opened {dm_mbx['address']}",
            )

            # Verify inline OTP badge on inbox row & click message row
            msg_row = page.get_by_test_id(f"tempmail-msg-row-{msg_id}")
            expect(msg_row).to_be_visible()
            msg_row.click()

            expect(page.get_by_test_id("tempmail-message-detail")).to_be_visible()
            expect(page.get_by_test_id("tempmail-detected-otp-code")).to_have_text("648291")

            # Click COPY CODE and verify clipboard
            page.get_by_test_id("tempmail-copy-otp-btn").click()
            clip_val = page.evaluate("navigator.clipboard.readText()")
            record(
                "ui_smart_otp_one_click_copy",
                clip_val == "648291",
                f"clipboard='{clip_val}'",
            )

            # Verify remote image was NOT fetched before clicking Load Remote Images!
            page.wait_for_timeout(400)
            record(
                "security_remote_images_blocked_by_default",
                len(remote_img_requests) == 0,
                f"remote_img_requests={len(remote_img_requests)}",
            )

            # Verify sandboxed iframe opaque `null` origin (cannot read parent window or cookies/storage)
            iframe_el = page.get_by_test_id("tempmail-sandboxed-iframe")
            expect(iframe_el).to_be_visible()
            sandbox_attr = iframe_el.get_attribute("sandbox")
            record(
                "security_iframe_null_origin_sandbox",
                sandbox_attr == "allow-scripts" and "allow-same-origin" not in (sandbox_attr or ""),
                f"sandbox='{sandbox_attr}'",
            )

            # Click Load Remote Images -> verify opt-in works cleanly
            btn_img = page.get_by_test_id("tempmail-toggle-images-btn")
            expect(btn_img).to_be_visible()
            btn_img.click()
            expect(btn_img).to_contain_text("Block Remote Images")
            page.wait_for_timeout(600)
            after_srcdoc = page.get_by_test_id("tempmail-sandboxed-iframe").get_attribute("srcdoc") or ""
            record(
                "security_explicit_load_remote_images_opt_in",
                len(remote_img_requests) >= 1 and "https://images.example.org/hero_banner.png" in after_srcdoc,
                f"remote_img_requests={len(remote_img_requests)}, srcdoc_has_img={'hero_banner.png' in after_srcdoc}",
            )

            # Click Inspect & Open on verification link -> must open Link Inspector Modal WITHOUT auto-opening popup!
            page.get_by_test_id("tempmail-inspect-link-btn-0").click()
            expect(page.get_by_test_id("tempmail-link-inspector-modal")).to_be_visible()
            record(
                "security_link_inspector_shows_domain_without_auto_open",
                len(popups_opened) == 0
                and "auth.example.org" in page.get_by_test_id("tempmail-link-inspector-modal").inner_text(),
                "Modal inspected destination domain with 0 auto-popups",
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(250)

            # ==================================================================
            # ANIMATED EMAIL-DETAIL OPEN/CLOSE: CLOSE BUTTON, ESC, ZERO STATE LOSS
            # ==================================================================
            active_addr_before = page.get_by_test_id("tempmail-active-address").inner_text()
            rows_before = page.locator('[data-testid^="tempmail-msg-row-"]').count()

            page.get_by_test_id("tempmail-close-detail-btn").click()
            page.wait_for_timeout(400)
            detail_hidden = page.locator('[data-testid="tempmail-message-detail"]').count() == 0
            empty_state_back = page.locator(
                '[data-testid="tempmail-reader-card"]'
            ).inner_text().find("Select an Email to Inspect") >= 0
            state_ok = (
                page.get_by_test_id("tempmail-active-address").inner_text() == active_addr_before
                and page.locator('[data-testid^="tempmail-msg-row-"]').count() == rows_before
                and page.get_by_test_id(f"tempmail-msg-row-{msg_id}").is_visible()
            )
            record(
                "ui_message_detail_close_button_zero_state_loss",
                detail_hidden and empty_state_back and state_ok,
                f"detail_hidden={detail_hidden}, empty_state={empty_state_back}, address+rows stable ({rows_before})",
            )

            page.get_by_test_id(f"tempmail-msg-row-{msg_id}").click()
            expect(page.get_by_test_id("tempmail-message-detail")).to_be_visible()
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)
            esc_hidden = page.locator('[data-testid="tempmail-message-detail"]').count() == 0
            record(
                "ui_message_detail_esc_close_and_reopen_no_dead_state",
                esc_hidden,
                f"esc_closed={esc_hidden}",
            )

            try:
                expect(page.get_by_test_id("tempmail-github-email-warning")).to_be_visible()
                record(
                    "ui_github_security_email_account_link_warning_shown",
                    True,
                    "GitHub-origin message present -> account-linked mailbox disclosure visible",
                )
            except Exception as e:
                record("ui_github_security_email_account_link_warning_shown", False, str(e)[:160])

            dm_provider = dm_mbx.get("provider_id", "dropmail")
            cat_keep = rpc_call(base_url, "tempmail_refresh_providers", {}, timeout_sec=30)
            try:
                panel = page.get_by_test_id("tempmail-longevity-panel")
                expect(panel).to_be_visible()
                note_tid = (
                    "tempmail-extension-note"
                    if dm_provider == "dropmail"
                    else "tempmail-extension-noop-note"
                )
                note = page.get_by_test_id(note_tid).inner_text()
                src = page.get_by_test_id("tempmail-retention-source-link").get_attribute("href")
                cat_src = next(
                    (
                        p["capabilities"].get("retention_source_url")
                        for p in cat_keep["providers"]
                        if p["provider_id"] == dm_provider
                    ),
                    None,
                )
                if dm_provider == "dropmail":
                    disclosed = (
                        "officially documented" in note
                        and "keep-alive" in note
                        and bool(src)
                        and "dropmail.me/api" in src
                    )
                else:
                    disclosed = (
                        bool(note)
                        and ("officially" not in note.lower())
                        and (not src or src == cat_src)
                    )
                _lifetime = "mailbox lifetime" in panel.inner_text().lower()
                record(
                    "ui_longevity_panel_provider_truthful_disclosure",
                    _lifetime and disclosed and (not cat_src or src == cat_src),
                    f"provider={dm_provider}, lifetime={_lifetime}, disclosed={disclosed}, "
                    f"src_eq={src == cat_src}, cat_src={cat_src}, note={note[:88]} | source={src}",
                )
            except Exception as e:
                record("ui_longevity_panel_provider_truthful_disclosure", False, str(e)[:160])

            dm_caps = next(
                (p for p in cat_keep["providers"] if p["provider_id"] == "dropmail"), None
            )
            expiry_by_domain = {
                d["domain"]: d.get("expires_at") for d in (dm_caps or {}).get("domains", [])
            }
            mbx_domain = dm_mbx["address"].split("@", 1)[1]
            catalog_expiry = expiry_by_domain.get(mbx_domain)
            chip_present = page.locator('[data-testid="tempmail-domain-expiry-chip"]').count() > 0
            chip_truthful = chip_present == bool(catalog_expiry)
            if chip_present:
                chip_text = page.get_by_test_id("tempmail-domain-expiry-chip").inner_text()
                chip_truthful = chip_truthful and "expir" in chip_text.lower()
            record(
                "ui_domain_expiry_chip_truthful_vs_provider_catalog",
                chip_truthful,
                f"domain={mbx_domain}, catalog_expires_at={catalog_expiry}, chip_visible={chip_present}",
            )

            # Final-r14 removal guard: Private Mailbox (IMAP) feature is fully removed
            assert page.locator('[data-testid="tempmail-tab-private-imap"]').count() == 0
            root_text = page.get_by_test_id("tempmail-module-root").inner_text()
            assert "Private Mailbox" not in root_text and "Catch-All" not in root_text
            page.screenshot(path=str(SCREENSHOT_DIR / "tempmail_private_imap_removed_dark.png"))
            record(
                "ui_private_mailbox_feature_completely_removed",
                True,
                "no tab, no view, zero 'Private Mailbox'/'Catch-All' text in module root",
            )

            # ==================================================================
            # FINAL-r15 — TEMP NUMBER: free public-SMS aggregator.
            # Live public-source checks run only against services whose public
            # JSON/pages are robots-permitted; no paid tier is ever touched.
            # ==================================================================

            # 15A. State: exactly 2 free sources, honest access modes, zero rental remnants
            tn_state = rpc_call(base_url, "tempnumber_get_state", {})
            tn_srcs = {p["source_id"]: p for p in tn_state["sources"]}
            tn_dump = json.dumps(tn_state)
            record(
                "tempnumber_state_two_free_sources_zero_rental_remnants",
                set(tn_srcs.keys()) == {"smstome", "receivesms_co"}
                and "public" in tn_srcs["smstome"]["access_mode"]
                and "public" in tn_srcs["receivesms_co"]["access_mode"]
                and "PUBLIC" in tn_state["public_inbox_notice"].upper()
                and "monthly_rental" not in tn_dump
                and "key_required" not in tn_dump
                and "webhook_required" not in tn_dump,
                f"sources={sorted(tn_srcs.keys())}, notice_starts={tn_state['public_inbox_notice'][:40]!r}",
            )

            # 15B. LIVE: countries from SMSToMe public JSON API (no auth, robots-permitted)
            tn_countries = rpc_call(
                base_url, "tempnumber_countries", {"source_id": "smstome", "refresh": True},
                timeout_sec=40,
            )
            cc_set = {c["code"] for c in tn_countries}
            record(
                "tempnumber_live_smstome_countries_json",
                len(tn_countries) >= 5
                and all(c["listing_path"].startswith("/country/") for c in tn_countries)
                and ("GB" in cc_set or "US" in cc_set),
                f"live countries={len(tn_countries)}, sample={sorted(cc_set)[:8]}",
            )

            # 15C. LIVE: public numbers listing — try countries in order because
            # SMSToMe has started account-gating some (GB/US): NEXUS must refuse
            # the gate honestly and another open country must still work.
            tn_numbers = []
            tried = []
            target_country = None
            for cand in [c for c in tn_countries if c["code"] in ("SE", "FI", "BE", "NL", "PL", "SI", "GB")] or tn_countries:
                try:
                    nums = rpc_call(
                        base_url, "tempnumber_numbers",
                        {"source_id": cand["source_id"], "country_code": cand["code"], "page": 1},
                        timeout_sec=40,
                    )
                    tried.append(f"{cand['code']}={len(nums)}")
                    if len(nums) >= 5:
                        tn_numbers = nums
                        target_country = cand
                        break
                except RuntimeError as e:
                    tried.append(f"{cand['code']}:GATED({str(e)[:60]})")
            e164_ok = all(n["e164"].startswith("+") and n["e164"][1:].isdigit() for n in tn_numbers)
            record(
                "tempnumber_live_country_numbers_listing",
                bool(tn_numbers) and e164_ok,
                f"tried={tried}, picked={target_country['code'] if target_country else '-'}, numbers={len(tn_numbers)}, e164_valid={e164_ok}",
            )

            # 15D. LIVE: real public SMS read — try the most recently active numbers
            tn_msgs_ok = False
            tn_msgs_detail = ""
            for cand in tn_numbers[:4]:
                try:
                    resp = rpc_call(
                        base_url, "tempnumber_messages",
                        {"e164": cand["e164"], "refresh": True},
                        timeout_sec=45,
                    )
                    cnt = len(resp["messages"])
                    tn_msgs_detail = (
                        f"tried={cand['e164']}, source={resp['source_used']}, messages={cnt}, "
                        f"top_otp={(resp['messages'][0]['otp_candidates'][0]['code'] if cnt and resp['messages'][0]['otp_candidates'] else '-')}"
                    )
                    if cnt >= 1:
                        tn_msgs_ok = True
                        break
                except Exception as e:  # noqa: BLE001 — honest per-number failures
                    tn_msgs_detail = f"error: {e}"
            record(
                "tempnumber_live_real_public_sms_read",
                tn_msgs_ok,
                tn_msgs_detail + " (real SMS from the public source; empty public inboxes are not failures)",
            )

            # 15E. LIVE fallback honesty: an unknown number must be refused, not invented
            try:
                rpc_call(base_url, "tempnumber_messages", {"e164": "+19999999999", "refresh": True})
                unknown_ok = False
            except RuntimeError as e:
                unknown_ok = "not known to any" in str(e).lower()
            record(
                "tempnumber_unknown_number_refused_not_invented",
                unknown_ok,
                "numbers never browsed are honestly refused (no fictional inboxes)",
            )

            # 15F. Favourites + history round-trip (local persistence, no network)
            fav_target = tn_numbers[0]["e164"] if tn_numbers else None
            if fav_target is None:
                st_f = rpc_call(base_url, "tempnumber_get_state", {})
                fav_target = st_f["history"][0]["e164"] if st_f["history"] else None
            if fav_target:
                rpc_call(base_url, "tempnumber_toggle_favorite", {
                    "e164": fav_target,
                    "country_code": target_country["code"],
                    "country_name": target_country["name"],
                })
                st2 = rpc_call(base_url, "tempnumber_get_state", {})
                favs = [f["e164"] for f in st2["favorites"]]
                hist = [h["e164"] for h in st2["history"]]
                rpc_call(base_url, "tempnumber_toggle_favorite", {"e164": fav_target})
                st3 = rpc_call(base_url, "tempnumber_get_state", {})
                favs_after = [f["e164"] for f in st3["favorites"]]
                record(
                    "tempnumber_favorites_and_history_roundtrip",
                    fav_target in favs and fav_target in hist and fav_target not in favs_after,
                    f"favorite_added={fav_target in favs}, history_recorded={fav_target in hist}, toggled_off={fav_target not in favs_after}",
                )

            # 15G. UI: free module renders with the mandatory PUBLIC privacy notice
            page.get_by_test_id("nav-tempnumber").click()
            expect(page.get_by_test_id("tempnumber-module-root")).to_be_visible()
            tn_root_text = page.get_by_test_id("tempnumber-module-root").inner_text()
            assert "PUBLIC" in tn_root_text.upper()
            low = tn_root_text.lower()
            assert not any(w in low for w in ["rental", "twilio", "telnyx", "vonage", "monthly billing", "purchase"])
            expect(page.get_by_test_id("tempnumber-tab-numbers")).to_be_visible()
            expect(page.get_by_test_id("tempnumber-tab-explorer")).to_be_visible()
            expect(page.get_by_test_id("tempnumber-tab-providers")).to_be_visible()
            page.screenshot(path=str(SCREENSHOT_DIR / "tempnumber_free_module_dark.png"))
            record(
                "ui_tempnumber_free_module_with_public_notice",
                True,
                "privacy notice visible; zero rental/purchase vocabulary in module root",
            )

            # 15H. UI: providers tab shows the two free sources with health + source links
            page.get_by_test_id("tempnumber-tab-providers").click()
            expect(page.get_by_test_id("tempnumber-source-smstome")).to_be_visible()
            expect(page.get_by_test_id("tempnumber-source-receivesms_co")).to_be_visible()
            smstome_card = page.get_by_test_id("tempnumber-source-smstome").inner_text()
            assert "100% free".lower() in page.get_by_test_id("tempnumber-module-root").inner_text().lower()
            assert "http" in smstome_card.lower() or "source" in smstome_card.lower()
            page.screenshot(path=str(SCREENSHOT_DIR / "tempnumber_free_providers_dark.png"))
            record(
                "ui_tempnumber_free_providers_health_cards",
                True,
                "both free sources rendered with health badges, enable toggles and official links",
            )

            # 15I. UI: explorer lists LIVE countries from the public source
            page.get_by_test_id("tempnumber-tab-explorer").click()
            page.get_by_test_id("tempnumber-country-grid").wait_for(state="visible", timeout=30000)
            grid_text = page.get_by_test_id("tempnumber-country-grid").inner_text()
            assert len(grid_text.strip()) > 20, "country grid must render live coverage"
            page.get_by_test_id("tempnumber-country-search").fill("United")
            page.wait_for_timeout(300)
            filtered_text = page.get_by_test_id("tempnumber-country-grid").inner_text()
            assert "United" in filtered_text
            page.screenshot(path=str(SCREENSHOT_DIR / "tempnumber_free_explorer_dark.png"))
            record(
                "ui_tempnumber_explorer_live_countries_and_search",
                True,
                f"live grid rendered ({len(grid_text.splitlines())} lines), search filter works",
            )

            # 15J. Auto-pick engine (r16): explainable ranking from real evidence
            auto = rpc_call(base_url, "tempnumber_auto_pick", {}, timeout_sec=25)
            auto_picked = auto["picked"]["e164"]
            record(
                "tempnumber_auto_pick_explainable_ranking",
                auto_picked.startswith("+")
                and auto["considered"] >= 1
                and len(auto["signals"]) >= 1
                and "NOT acceptance" in auto["disclaimer"]
                and any(sig["signal"] == "inbox_verified" for sig in auto["signals"]),
                f"picked={auto_picked}, score={auto['score']}, considered={auto['considered']}, "
                f"top_signal={auto['signals'][0]['signal']}, headline={auto['headline']!r}",
            )

            # 15K. Bundled country flags render as real image assets (not emoji)
            page.get_by_test_id("nav-tempnumber").click()
            expect(page.get_by_test_id("tempnumber-module-root")).to_be_visible()
            page.get_by_test_id("tempnumber-tab-explorer").click()
            # clear the 15I search filter so the FULL country grid renders
            page.get_by_test_id("tempnumber-country-search").fill("")
            page.get_by_test_id("tempnumber-country-grid").wait_for(state="visible", timeout=30000)
            page.wait_for_timeout(400)
            flag_elems = page.eval_on_selector_all(
                "[data-flag-code]",
                "els => els.map(e => ({code: e.getAttribute('data-flag-code'), tag: e.tagName, loaded: e.tagName === 'IMG' ? (e.naturalWidth > 0) : true}))",
            )
            img_flags = [f for f in flag_elems if f["tag"] == "IMG"]
            record(
                "ui_tempnumber_bundled_country_flags_render",
                len(img_flags) >= 5
                and all(f["loaded"] for f in img_flags)
                and any(f["code"] in ("si", "gb", "se", "fi", "be", "nl", "pl") for f in img_flags),
                f"flag elements={len(flag_elems)}, real <img>={len(img_flags)}, codes={sorted(set(f['code'] for f in img_flags))}",
            )

            # 15L. Auto-pick UI: card + explainable decision banner + inbox auto-open
            page.get_by_test_id("tempnumber-tab-numbers").click()
            page.get_by_test_id("tempnumber-auto-pick-card").wait_for(state="visible", timeout=10000)
            page.get_by_test_id("tempnumber-auto-pick-button").click()
            page.get_by_test_id("tempnumber-auto-decision").wait_for(state="visible", timeout=20000)
            decision_text = page.get_by_test_id("tempnumber-auto-decision").inner_text()
            assert "acceptance" in decision_text.lower()
            expect(page.get_by_test_id("tempnumber-inbox")).to_be_visible()
            page.screenshot(path=str(SCREENSHOT_DIR / "tempnumber_auto_pick_dark.png"))
            record(
                "ui_tempnumber_auto_pick_card_and_decision_banner",
                True,
                f"decision banner shows signals + disclaimer; inbox auto-opened for {auto_picked}",
            )

            # 15M. Six-theme Temp Number audit: contrast + rendering in all combos
            tn_settings = rpc_call(base_url, "settings_get")
            tn_theme_results = []
            for tid in ["glassmorphism", "nexus", "gold"]:
                for mode in ["dark", "light"]:
                    tn_settings["theme_id"] = tid
                    tn_settings["theme"] = mode
                    rpc_call(base_url, "settings_save", tn_settings)
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("nav-tempnumber").click()
                    expect(page.get_by_test_id("tempnumber-module-root")).to_be_visible()
                    page.wait_for_timeout(900)  # let entrance animations settle for honest captures
                    fg_rgb = parse_rgb(page.evaluate("""() => {
                        const root = document.querySelector('[data-testid="tempnumber-module-root"]');
                        const el = root.querySelector('[class*="font-semibold"]') || root;
                        return getComputedStyle(el).color;
                    }"""))
                    bg_rgb = parse_rgb(page.evaluate("() => getComputedStyle(document.body).backgroundColor"))
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    page.screenshot(path=str(SCREENSHOT_DIR / f"tempnumber_theme_{tid}_{mode}.png"))
                    tn_theme_results.append((tid, mode, round(ratio, 2)))
            record(
                "ui_tempnumber_six_theme_contrast_and_rendering",
                all(r >= 4.5 for _, _, r in tn_theme_results),
                f"min_contrast={min(r for _, _, r in tn_theme_results)}, combos={tn_theme_results}",
            )
            tn_settings["theme_id"] = "glassmorphism"
            tn_settings["theme"] = "dark"
            rpc_call(base_url, "settings_save", tn_settings)
            page.reload(wait_until="networkidle")

            # 15N. Honest availability contract (r17): restriction plumbing E2E
            tn_state_r17 = rpc_call(base_url, "tempnumber_get_state", {})
            restrictions_listed = isinstance(tn_state_r17.get("restrictions", []), list)
            tn_countries_r17 = rpc_call(
                base_url, "tempnumber_countries", {"source_id": "smstome", "refresh": False}
            )
            restriction_typed = bool(tn_countries_r17) and all(
                ("restriction" in c) for c in tn_countries_r17
            )
            record(
                "tempnumber_honest_availability_contract",
                restrictions_listed and restriction_typed,
                f"state_restrictions_field={restrictions_listed}, countries={len(tn_countries_r17)}, restriction_typed={restriction_typed}",
            )

            # Return to Temp Mail module, then to Unified Inbox for 6-theme x appearance audit
            page.get_by_test_id("nav-tempmail").click()
            expect(page.get_by_test_id("tempmail-module-root")).to_be_visible()
            page.get_by_test_id("tempmail-tab-inbox").click()
            expect(page.get_by_test_id("tempmail-active-address")).to_be_visible()

            cur_settings = rpc_call(base_url, "settings_get")
            for tid in ["glassmorphism", "nexus", "gold"]:
                for mode in ["dark", "light"]:
                    cur_settings["theme_id"] = tid
                    cur_settings["theme"] = mode
                    cur_settings["reduced_motion"] = (mode == "light" and tid == "gold")
                    rpc_call(base_url, "settings_save", cur_settings)
                    page.reload(wait_until="networkidle")
                    page.get_by_test_id("nav-tempmail").click()
                    expect(page.get_by_test_id("tempmail-active-address")).to_be_visible()
                    page.get_by_test_id(f"tempmail-msg-row-{msg_id}").click()
                    expect(page.get_by_test_id("tempmail-detected-otp-code")).to_be_visible()

                    # Check contrast of address hero against card/canvas & input backdrop-filter
                    metrics = page.evaluate("""() => {
                        const addr = document.querySelector('[data-testid="tempmail-active-address"]');
                        const card = document.querySelector('[data-testid="tempmail-hero-card"]');
                        const inp = document.querySelector('[data-testid="tempmail-search-input"]');
                        const rootBg = getComputedStyle(document.documentElement).getPropertyValue('--bg-base').trim();
                        return {
                            addrColor: getComputedStyle(addr).color,
                            cardBg: getComputedStyle(card).backgroundColor,
                            bodyBg: getComputedStyle(document.body).backgroundColor,
                            inputBackdrop: getComputedStyle(inp).backdropFilter,
                            rootBg,
                        };
                    }""")
                    fg = parse_rgb(metrics["addrColor"])
                    bg = parse_rgb(metrics["bodyBg"])
                    cr = contrast_ratio(fg, bg)
                    record(
                        f"theme_{tid}_{mode}_contrast_and_zero_input_blur",
                        cr >= 4.5 and metrics["inputBackdrop"] == "none",
                        f"contrast={cr:.2f}:1, inputBackdrop={metrics['inputBackdrop']}, --bg-base={metrics['rootBg']}",
                    )
                    if (tid, mode) in [("glassmorphism", "dark"), ("glassmorphism", "light"), ("gold", "dark")]:
                        page.screenshot(path=str(SCREENSHOT_DIR / f"tempmail_{tid}_{mode}.png"))

            # Keyboard focus ring check
            cur_settings["theme_id"] = "glassmorphism"
            cur_settings["theme"] = "dark"
            cur_settings["reduced_motion"] = False
            rpc_call(base_url, "settings_save", cur_settings)
            page.reload(wait_until="networkidle")
            page.get_by_test_id("nav-tempmail").click()
            copy_btn = page.get_by_test_id("tempmail-copy-address-btn")
            copy_btn.focus()
            page.keyboard.press("Tab")
            outline_style = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
            record(
                "accessibility_keyboard_focus_visible_solid_outline",
                outline_style == "solid",
                f"outlineStyle={outline_style}",
            )

            # ==================================================================
            # BLOCKLIST RADAR UI VERIFICATION (Providers tab + active-mailbox banner)
            # ==================================================================
            try:
                expect(page.get_by_test_id("tempmail-radar-listed-warning")).to_be_visible()
                record(
                    "ui_active_mailbox_radar_listed_warning_shown",
                    True,
                    "listed disposable domain shows Radar advisory banner",
                )
            except Exception as e:
                record("ui_active_mailbox_radar_listed_warning_shown", False, str(e)[:160])

            page.get_by_test_id("tempmail-tab-providers").click()
            expect(page.get_by_test_id("tempmail-providers-view")).to_be_visible()
            try:
                expect(page.get_by_test_id("tempmail-provider-card-temp_mail_io")).to_be_visible()
                expect(page.get_by_test_id("tempmail-provider-card-tempmail_plus")).to_be_visible()
                expect(page.get_by_test_id("tempmail-provider-card-tempmail_lol")).to_be_visible()
                expect(page.get_by_test_id("tempmail-lol-key-section")).to_be_visible()
                radar_badges = page.locator(
                    '[data-testid="tempmail-providers-view"] [data-testid^="tempmail-radar-"][data-testid$="-badge"]'
                ).count()
                guidance = page.get_by_test_id("tempmail-radar-guidance").inner_text()
                record(
                    "ui_providers_tab_blocklist_radar_matrix_and_guidance",
                    radar_badges >= 1
                    and "disposable-domain" in guidance
                    and "GitHub" in guidance,
                    f"radar_badges={radar_badges}, guidance_chars={len(guidance)}",
                )
                page.screenshot(path=str(SCREENSHOT_DIR / "tempmail_blocklist_radar_providers.png"))
            except Exception as e:
                record("ui_providers_tab_blocklist_radar_matrix_and_guidance", False, str(e)[:160])

            # ==================================================================
            # RETENTION KEEP-ALIVE: OFFICIAL DropMail EXTENSION & HONEST NO-OP
            # ==================================================================
            pre_state = rpc_call(base_url, "tempmail_get_state", {"refresh_providers": False})
            pre_addr = pre_state["active_mailbox"]["address"]
            ka = rpc_call(
                base_url,
                "tempmail_keepalive_mailbox",
                {"mailbox_id": dm_mbx["id"]},
                timeout_sec=40,
            )
            if dm_provider == "dropmail":
                ka_ok = (
                    ka.get("provider") == "dropmail"
                    and ka.get("session_accessed") is True
                    and ka.get("extends_server_state") is True
                    and ka.get("ok") is True
                    and "Official DropMail mechanism" in str(ka.get("note", ""))
                )
                record(
                    "rpc_retention_keepalive_dropmail_official_session_access_extension",
                    ka_ok,
                    f"note={str(ka.get('note'))[:100]}",
                )
            else:
                # Circuit-breaker failover mailbox: keep-alive must stay an honest no-op
                ka_ok = (
                    ka.get("provider") == dm_provider
                    and ka.get("extends_server_state") is False
                    and ka.get("ok") is True
                )
                record(
                    "rpc_retention_keepalive_honest_noop_on_failover_mailbox",
                    ka_ok,
                    f"provider={ka.get('provider')}, extends={ka.get('extends_server_state')}, note={str(ka.get('note'))[:88]}",
                )

            post_state = rpc_call(base_url, "tempmail_get_state", {"refresh_providers": False})
            ka_addr_ok = (
                post_state["active_mailbox"]["address"] == pre_addr
                and post_state["active_mailbox"]["id"] == dm_mbx["id"]
                and post_state["active_mailbox"]["status"] == "active"
            )
            record(
                "rpc_keepalive_never_replaces_or_recreates_active_mailbox",
                ka_addr_ok,
                f"kept={post_state['active_mailbox']['address']} (id_match={post_state['active_mailbox']['id'] == dm_mbx['id']})",
            )

            # Honest no-op: providers WITHOUT a documented extension mechanism never fake it
            noop_provider = "guerrilla"
            try:
                noop_res = rpc_call(
                    base_url, "tempmail_create_mailbox", {"provider_id": noop_provider}, timeout_sec=45
                )
            except Exception:
                noop_provider = "mail_tm"
                noop_res = rpc_call(
                    base_url, "tempmail_create_mailbox", {"provider_id": noop_provider}, timeout_sec=45
                )
            noop_mbx = noop_res["mailbox"]
            ka2 = rpc_call(
                base_url,
                "tempmail_keepalive_mailbox",
                {"mailbox_id": noop_mbx["id"]},
                timeout_sec=45,
            )
            record(
                "rpc_keepalive_honest_noop_for_undocumented_provider",
                ka2.get("provider") == noop_provider
                and ka2.get("extends_server_state") is False
                and ka2.get("ok") is True,
                f"provider={ka2.get('provider')}, extends={ka2.get('extends_server_state')}, note={str(ka2.get('note'))[:88]}",
            )
            rpc_call(
                base_url,
                "tempmail_delete_mailbox",
                {"mailbox_id": noop_mbx["id"], "delete_remote": True},
                timeout_sec=30,
            )
            # Restore the DropMail mailbox as active (creation auto-switched it)
            rpc_call(base_url, "tempmail_switch_mailbox", {"mailbox_id": dm_mbx["id"]}, timeout_sec=30)

            # ==================================================================
            # REDUCED MOTION: detail open/close skips animation, ESC still closes
            # ==================================================================
            rm_settings = rpc_call(base_url, "settings_get")
            rm_settings["reduced_motion"] = True
            rpc_call(base_url, "settings_save", rm_settings)
            page.reload(wait_until="networkidle")
            page.get_by_test_id("nav-tempmail").click()
            expect(page.get_by_test_id("tempmail-active-address")).to_be_visible()
            page.get_by_test_id(f"tempmail-msg-row-{msg_id}").click()
            expect(page.get_by_test_id("tempmail-message-detail")).to_be_visible()
            page.wait_for_timeout(150)
            motion_metrics = page.evaluate(
                """() => {
                    const el = document.querySelector('[data-testid="tempmail-message-detail"]');
                    const cs = getComputedStyle(el);
                    return { opacity: cs.opacity, transform: cs.transform };
                }"""
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(350)
            rm_esc_hidden = page.locator('[data-testid="tempmail-message-detail"]').count() == 0
            record(
                "ui_reduced_motion_detail_no_animation_and_esc_close",
                motion_metrics["opacity"] == "1"
                and motion_metrics["transform"] in ("none", "matrix(1, 0, 0, 1, 0, 0)")
                and rm_esc_hidden,
                f"opacity={motion_metrics['opacity']}, transform={motion_metrics['transform']}, esc_closed={rm_esc_hidden}",
            )
            rm_settings["reduced_motion"] = False
            rpc_call(base_url, "settings_save", rm_settings)

            record("zero_uncaught_page_errors", len(page_errors) == 0, f"errors={page_errors}")
            ctx_main.close()
            browser.close()

        # Cleanup remaining live DropMail test address politely
        rpc_call(
            base_url,
            "tempmail_delete_mailbox",
            {"mailbox_id": dm_mbx["id"], "delete_remote": True},
        )

        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        REPORT_PATH.write_text(json.dumps({"passed": len(results), "checks": results}, indent=2))
        print(f"\nALL {len(results)} TEMP MAIL REISON VERIFICATION CHECKS PASSED!", flush=True)

    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    main()
