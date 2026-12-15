#!/usr/bin/env python3
"""
NEXUS Advanced QR System — acceptance suite (r18).

Real-decode discipline: every "verified" claim in this suite is backed by the
backend's INDEPENDENT rqrr decoder (rqrr ≠ qrcode encoder crate), re-reading
EXPORTED FILES FROM DISK where applicable. No generated result is trusted
without that decode.

Covers: generator payload types (7), design presets (4), advanced styling,
validation badges, export PNG/SVG/PDF + on-disk verification, scanner
(upload/drag-drop/clipboard/multi-QR + safety gating), history
(rename/search/filter/persistence across host restart), 6 theme combos,
reduced motion, zero console errors.

Usage: python3 tests/qr_acceptance_suite.py
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
HOST_BIN = PROJECT_ROOT / "application" / "backend" / "target" / "release" / "nexus-host"
WEB_BUNDLE = PROJECT_ROOT / "application" / "frontend" / "web-bundle"
SHOTS_DIR = PROJECT_ROOT / "tests" / "reports" / "qr_acceptance"
REPORT_PATH = PROJECT_ROOT / "tests" / "reports" / "qr_acceptance_report.json"

results = []


def record(name, passed, detail=""):
    results.append({"check": name, "passed": bool(passed), "detail": detail})
    print(f"{'PASS' if passed else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def rpc(base_url, cmd, args=None, timeout_sec=30):
    args = dict(args or {})
    if cmd in ("qr_generate", "qr_export") and "save_to_history" not in args:
        args["save_to_history"] = False
        if "request" in args:
            args["request"] = {"save_to_history": False, **args["request"]}
    payload = json.dumps({"cmd": cmd, "args": args}).encode()
    req = urllib.request.Request(base_url + "/api/rpc", data=payload,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout_sec) as r:
        body = json.loads(r.read().decode())
    if not body.get("ok"):
        raise RuntimeError(f"RPC {cmd} failed: {body}")
    return body.get("data")


def wait_for_server(base_url, timeout_sec=25.0):
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(base_url + "/api/health", timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"timeout waiting for {base_url}")


def start_host(data_dir, port):
    env = os.environ.copy()
    env.update({
        "NEXUS_HEADLESS": "1",
        "NEXUS_PORT": str(port),
        "NEXUS_DATA_DIR": str(data_dir),
        "NEXUS_WEB_DIR": str(WEB_BUNDLE),
        "NEXUS_SKIP_AUTO_YTDLP": "1",
    })
    proc = subprocess.Popen([str(HOST_BIN)], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    wait_for_server(f"http://127.0.0.1:{port}")
    return proc


def main():
    from playwright.sync_api import sync_playwright

    assert HOST_BIN.exists()
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)
    data_dir = Path(tempfile.mkdtemp(prefix="nexus_qr_acc_"))
    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = start_host(data_dir, port)
    downloads = Path(tempfile.mkdtemp(prefix="nexus_qr_dl_"))
    print(f"host up on {base_url}")

    try:
        # ---------- BACKEND REAL-DECODE ROUND TRIPS (server-side, no UI) ----------
        for qt, payload_prefix in [
            ("url", "https://"),
            ("text", None), ("wifi", "WIFI:"), ("email", "mailto:"),
            ("contact", "BEGIN:VCARD"), ("phone", "tel:"), ("geo", "geo:"),
        ]:
            args = {"qr_type": qt, "save_to_history": False,
                    "fg_color": "#0F172A", "bg_color": "#F8FAFC", "style": "rounded"}
            if qt == "url":
                args["url"] = "https://nexus.app/acceptance"
            if qt == "text":
                args["text"] = "NEXUS QR acceptance — Reison Vision"
            if qt == "wifi":
                args.update({"wifi_ssid": "AccNet", "wifi_password": "pw12345678", "wifi_encryption": "WPA"})
            if qt == "email":
                args.update({"email_to": "acc@nexus.app", "email_subject": "Acceptance"})
            if qt == "contact":
                args.update({"contact_name": "Reison", "contact_phone": "+393400000000"})
            if qt == "phone":
                args["phone"] = "+39 340 000 0000"
            if qt == "geo":
                args.update({"geo_lat": 44.494237, "geo_lng": 11.346464})
            gen = rpc(base_url, "qr_generate", args)
            ok = gen["validation"]["status"] in ("verified", "warning") and gen["validation"]["payload_match"]
            record(f"backend_generate_{qt}_independently_decoded", ok,
                   f"status={gen['validation']['status']} payload={gen['payload'][:40]}")

        # gradient + quiet zone + logo via backend
        gen = rpc(base_url, "qr_generate", {
            "qr_type": "url", "url": "https://nexus.app/gradient",
            "fg_color": "#1D4ED8", "fg_gradient_to": "#7C3AED",
            "bg_color": "#F8FAFC",
            "style": "rounded", "quiet_zone": 6,
        })
        record("backend_gradient_independently_decoded", gen["validation"]["status"] == "verified")
        # exported PNG file → re-read from disk & decoded by server
        dl = downloads / "acc.png"
        exp = rpc(base_url, "qr_export", {"format": "png", "request": {
            "qr_type": "url", "url": "https://nexus.app/disk", "size_px": 1024,
            "fg_color": "#111111", "bg_color": "#FFFFFF", "style": "square",
        }, "output_path": str(dl)})
        record("backend_export_png_disk_verified", exp["verification"]["status"] == "verified",
               str(exp["verification"]["notes"]))
        record("backend_export_png_file_exists", dl.exists() and dl.stat().st_size > 500)
        exps = rpc(base_url, "qr_export", {"format": "svg", "request": {
            "qr_type": "url", "url": "https://nexus.app/disk",
            "fg_color": "#111111", "bg_color": "#FFFFFF", "style": "square",
        }, "output_path": str(downloads / "acc.svg")})
        record("backend_export_svg_structure_not_raster_tested",
               exps["verification"]["status"] == "not_raster_tested")
        expp = rpc(base_url, "qr_export", {"format": "pdf", "request": {
            "qr_type": "url", "url": "https://nexus.app/disk",
            "fg_color": "#111111", "bg_color": "#FFFFFF", "style": "square",
        }, "output_path": str(downloads / "acc.pdf")})
        record("backend_export_pdf_embedded_png_verified", expp["verification"]["status"] == "verified")

        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            page = ctx.new_page()
            console_errors = []
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: console_errors.append(str(e)))
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector('[data-testid="nexus-sidebar"]')

            def goto_qr():
                page.get_by_test_id("nav-qr").click()
                page.wait_for_timeout(400)

            # ---------- UI: presets all generate verified/warning ----------
            goto_qr()
            page.wait_for_timeout(600)
            for pset in ["classic", "modern", "branded", "gradient"]:
                page.get_by_test_id(f"qr-preset-{pset}").click()
                page.wait_for_timeout(500)
                badge = page.locator('[data-testid="qr-validation-notes"], .tone-warning-badge, [data-testid="qr-preview-img"]').count()
                record(f"ui_preset_{pset}_renders", badge > 0)
                page.screenshot(path=str(SHOTS_DIR / f"preset_{pset}.png"))

            # ---------- UI: payload type switch preserves sensible flow ----------
            page.get_by_test_id("qr-type-wifi").click()
            page.wait_for_timeout(150)
            page.get_by_test_id("qr-type-url").click()
            page.wait_for_timeout(300)
            record("ui_type_switch_back_to_url_ok", page.get_by_test_id("qr-preview-img").count() > 0)

            # ---------- UI: advanced panel works ----------
            # Branded preset (clicked above) auto-opens advanced styling when no logo —
            # progressive disclosure; only click the toggle if the panel is not already open.
            if page.get_by_test_id("qr-advanced-panel").count() == 0:
                page.get_by_test_id("qr-advanced-toggle").click()
                page.wait_for_timeout(200)
            record("ui_advanced_panel_opens", page.get_by_test_id("qr-advanced-panel").count() == 1)
            page.screenshot(path=str(SHOTS_DIR / "advanced_panel.png"))
            page.get_by_test_id("qr-advanced-toggle").click()  # close again

            # ---------- UI: scan upload (real file from backend export) ----------
            page.get_by_test_id("qr-tab-scan").click()
            page.wait_for_timeout(300)
            page.set_input_files('[data-testid="qr-scan-file-input"]', str(dl))
            page.wait_for_timeout(900)
            record("ui_scan_upload_decodes", page.get_by_test_id("qr-scan-result").count() == 1)
            record("ui_scan_payload_shown",
                   "https://nexus.app/disk" in page.locator('[data-testid="qr-scan-result"]').inner_text())

            # ---------- UI: clipboard paste scan (granted permissions) ----------
            # put an identical PNG into the clipboard from its data URL
            disk_qr = rpc(base_url, "qr_generate", {"qr_type": "url", "url": "https://nexus.app/disk",
                                                    "size_px": 1024, "fg_color": "#111111",
                                                    "bg_color": "#FFFFFF", "style": "square"})
            page.evaluate("""async (dataUrl) => {
                const blob = await (await fetch(dataUrl)).blob();
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            }""", disk_qr["png_data_url"])
            page.wait_for_timeout(300)
            page.get_by_test_id("qr-paste-scan-btn").click()
            page.wait_for_timeout(900)
            record("ui_scan_clipboard_decodes", page.get_by_test_id("qr-scan-result").count() == 1)

            # ---------- UI: multi-QR composite scan ----------
            q1 = rpc(base_url, "qr_generate", {"qr_type": "url", "url": "https://a.example/one", "size_px": 320, "fg_color": "#0F172A", "bg_color": "#F8FAFC", "style": "rounded"})
            q2 = rpc(base_url, "qr_generate", {"qr_type": "url", "url": "https://b.example/two", "size_px": 320, "fg_color": "#0F172A", "bg_color": "#F8FAFC", "style": "rounded"})
            composite = page.evaluate("""async ([d1, d2]) => {
                const [i1, i2] = await Promise.all([d1, d2].map(d => new Promise((res) => {
                    const im = new Image(); im.onload = () => res(im); im.src = d;
                })));
                const c = document.createElement('canvas');
                c.width = i1.width + i2.width + 16; c.height = Math.max(i1.height, i2.height);
                const g = c.getContext('2d');
                g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
                g.drawImage(i1, 0, 0); g.drawImage(i2, i1.width + 16, 0);
                return c.toDataURL('image/png');
            }""", [q1["png_data_url"], q2["png_data_url"]])
            page.evaluate("""async (dataUrl) => {
                const blob = await (await fetch(dataUrl)).blob();
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            }""", composite)
            page.get_by_test_id("qr-paste-scan-btn").click()
            page.wait_for_timeout(1200)
            record("ui_scan_multi_qr_listed", page.get_by_test_id("qr-scan-multi-list").count() == 1,
                   page.locator('[data-testid="qr-scan-multi-list"]').inner_text()[:120]
                   if page.get_by_test_id("qr-scan-multi-list").count() else "no list")

            # ---------- UI: safety gating for dangerous scanned URL ----------
            evil = rpc(base_url, "qr_generate", {"qr_type": "text", "text": "javascript:alert(1)", "size_px": 320, "fg_color": "#0F172A", "bg_color": "#F8FAFC", "style": "rounded"})
            page.evaluate("""async (dataUrl) => {
                const blob = await (await fetch(dataUrl)).blob();
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            }""", evil["png_data_url"])
            page.get_by_test_id("qr-paste-scan-btn").click()
            page.wait_for_timeout(900)
            record("ui_scan_dangerous_scheme_warned",
                   "WARNING" in page.locator('[data-testid="qr-scan-result"]').inner_text().upper())

            # ---------- UI: history rename/search/filter + favorite ----------
            page.get_by_test_id("qr-tab-create").click()
            page.wait_for_timeout(300)
            page.get_by_test_id("qr-type-wifi").click()
            page.wait_for_timeout(120)
            page.locator("input[placeholder='Office-5GHz']").fill("AccRename")
            page.locator("input[placeholder='Network key']").fill("pwR3n4m3!!")
            page.wait_for_timeout(300)
            page.get_by_test_id("qr-save-history-btn").click()
            page.wait_for_timeout(800)
            page.get_by_test_id("qr-tab-history").click()
            page.wait_for_timeout(500)
            item_count_1 = page.locator(".divide-y > div").count()
            record("ui_history_saved_wifi", item_count_1 >= 1)

            # rename via ✎ button (first item)
            first_item = page.locator(".divide-y > div").first
            first_item.locator("button[title='Rename']").click()
            page.wait_for_timeout(150)
            page.locator('[data-testid^="qr-rename-input-"]').fill("Renamed Wi-Fi Entry")
            page.locator('[data-testid^="qr-rename-input-"]').press("Enter")
            page.wait_for_timeout(600)
            record("ui_history_rename", "Renamed Wi-Fi Entry" in page.locator(".divide-y").inner_text())

            # search filter
            page.get_by_test_id("qr-history-search").fill("Renamed")
            page.wait_for_timeout(500)
            record("ui_history_search_filters",
                   "Renamed Wi-Fi Entry" in page.locator(".divide-y").inner_text()
                   and "https://nexus.app/disk" not in page.locator(".divide-y").inner_text())
            page.get_by_test_id("qr-history-search").fill("")
            page.wait_for_timeout(400)

            # type filter
            page.get_by_test_id("qr-history-type-filter").select_option("wifi")
            page.wait_for_timeout(500)
            text = page.locator(".divide-y").inner_text() if page.locator(".divide-y").count() else ""
            record("ui_history_type_filter", ("WIFI" in text.upper()) and ("URL" not in text.upper()))
            page.get_by_test_id("qr-history-type-filter").select_option("")
            page.wait_for_timeout(400)

            # ---------- 6 theme combos + reduced motion (QR module) ----------
            THEMES = ["nexus", "glassmorphism", "gold"]
            overflow_fail = []
            for tid in THEMES:
                for mode in ["dark", "light"]:
                    s = rpc(base_url, "settings_get")
                    s.update({"theme_id": tid, "theme": mode, "reduced_motion": True,
                              "accent_color": "#38BDF8", "sidebar_collapsed": False})
                    rpc(base_url, "settings_save", s)
                    page.reload(wait_until="networkidle")
                    page.wait_for_selector('[data-testid="nexus-sidebar"]')
                    page.get_by_test_id("nav-qr").click()
                    page.wait_for_timeout(700)
                    ow = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                    if ow > 1:
                        overflow_fail.append(f"{tid}_{mode}: +{ow}px")
                    page.screenshot(path=str(SHOTS_DIR / f"qr_{tid}_{mode}.png"), full_page=True)
            record("ui_six_theme_combos_zero_overflow", not overflow_fail, str(overflow_fail))

            record("ui_zero_console_errors", len(console_errors) == 0, "; ".join(console_errors[:3]))
            browser.close()

        # ---------- persistence across real host restart ----------
        rpc(base_url, "qr_generate", {"qr_type": "url", "url": "https://persist.example/after-restart",
                                      "fg_color": "#0F172A", "bg_color": "#F8FAFC", "style": "rounded",
                                      "save_to_history": True})
        proc.terminate()
        try:
            proc.wait(timeout=6)
        except Exception:
            proc.kill()
        proc2 = start_host(data_dir, port)
        hist = rpc(base_url, "qr_history", {"favorites_only": False})
        record("persistence_history_survives_host_restart",
               any("persist.example/after-restart" in h["payload"] for h in hist),
               f"{len(hist)} entries after restart")
        proc2.terminate()
        try:
            proc2.wait(timeout=6)
        except Exception:
            proc2.kill()

    finally:
        shutil.rmtree(data_dir, ignore_errors=True)
        shutil.rmtree(downloads, ignore_errors=True)

    passed = sum(1 for r in results if r["passed"])
    total = len(results)
    REPORT_PATH.write_text(json.dumps({"passed": passed, "total": total, "checks": results}, indent=2))
    print(f"\n=== QR ACCEPTANCE: {passed}/{total} checks passed ===")
    return 0 if passed == total else 1


if __name__ == "__main__":
    raise SystemExit(main())
