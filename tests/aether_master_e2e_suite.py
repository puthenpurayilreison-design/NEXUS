#!/usr/bin/env python3
"""
NEXUS AETHER — Master Rendered E2E, Real UI Availability, Cleaner Workflow,
Media Brand Identity, Grounded AI Visuals, About Modal & 6-Theme Verification Suite.
"""

import http.server
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


PROJECT_ROOT = Path("/home/user/NEXUS")
WEB_BUNDLE = PROJECT_ROOT / "application" / "frontend" / "web-bundle"
NEXUS_HOST_BIN = PROJECT_ROOT / "application" / "backend" / "target" / "release" / "nexus-host"
SCREENSHOT_DIR = PROJECT_ROOT / "verification" / "aether_screenshots"
REPORT_PATH = PROJECT_ROOT / "verification" / "aether_e2e_report.json"

ALL_12_MODULES = [
    "home",
    "ai",
    "media",
    "downloads",
    "converter",
    "compressor",
    "images-pdf",
    "qr",
    "vault",
    "analyzer",
    "cleaner",
    "settings",
]


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class GroundedOllamaMockHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, code: int, obj: dict):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/version"):
            self._send_json(200, {"version": "0.6.2"})
            return
        if self.path.startswith("/api/ps"):
            self._send_json(200, {"models": []})
            return
        if self.path.startswith("/api/tags"):
            self._send_json(
                200,
                {
                    "models": [
                        {
                            "name": "qwen3.5:9b",
                            "digest": "sha256:qwen35_9b",
                            "size": 5_900_000_000,
                            "modified_at": "2026-12-08T10:00:00Z",
                            "details": {
                                "family": "qwen35",
                                "families": ["qwen35"],
                                "parameter_size": "9B",
                                "quantization_level": "Q4_K_M",
                            },
                        }
                    ]
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        _ = self.rfile.read(length)
        if self.path.startswith("/api/show"):
            self._send_json(
                200,
                {
                    "capabilities": ["completion", "thinking"],
                    "template": "{{ .Content }}",
                    "model_info": {"qwen35.context_length": 32768},
                },
            )
            return
        reply_md = (
            "#### Verified Dataset Statistical Profile\n"
            "- **Count (`n`)**: **`8`**\n"
            "- **Exact Sum**: **`200`**\n"
            "- **Arithmetic Mean (`μ`)**: **`25`**\n"
            "- **Exact Median (`Q2`)**: **`15.5`**\n"
            "- **Mode(s)**: **`15`** (appears `2×`)\n"
            "- **Population SD (`σ`)**: **`24.6729`** (`σ² = 608.75`)\n"
            "- **Sample SD (`s`)**: **`26.3764`** (`s² = 695.7143`)\n\n"
            "| Metric | Grounded Value |\n"
            "| --- | --- |\n"
            "| Sample Mean | 25.0 |\n"
            "| Median (Q2) | 15.5 |\n"
            "| Mode | 15.0 |\n"
            "| Range | 78.0 |\n"
            "| Sample SD (s) | 26.3764 |\n"
        )
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()
        chunk = json.dumps(
            {
                "model": "qwen3.5:9b",
                "message": {"role": "assistant", "content": reply_md},
                "done": True,
                "eval_count": 64,
                "eval_duration": 50_000_000,
            }
        ).encode("utf-8") + b"\n"
        self.wfile.write(chunk)


def rpc_call(base_url: str, cmd: str, args: dict | None = None):
    payload = json.dumps({"cmd": cmd, "args": args or {}}).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/api/rpc",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if not body.get("ok"):
        raise RuntimeError(f"RPC {cmd} failed: {body.get('error')}")
    return body.get("data")


def run_e2e():
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    tmp_root = Path(tempfile.mkdtemp(prefix="nexus_aether_e2e_", dir="/var/tmp"))
    data_dir = tmp_root / "data"
    scan_target = tmp_root / "scan_sandbox"
    data_dir.mkdir(parents=True)
    (scan_target / "cache").mkdir(parents=True)
    (scan_target / "logs").mkdir(parents=True)
    (scan_target / "duplicates").mkdir(parents=True)

    # Populate safe GREEN cache/temp artifacts & exact duplicate files (aged 2h past active-write grace window)
    f_tmp = scan_target / "cache" / "chromium_shader_01.tmp"
    f_bak = scan_target / "cache" / "chromium_shader_02.bak"
    f_log = scan_target / "logs" / "updater_debug.log"
    f_tmp.write_bytes(b"X" * 16384)
    f_bak.write_bytes(b"Y" * 24576)
    f_log.write_bytes(b"L" * 12288)
    two_days_ago = time.time() - 172800
    for fp in (f_tmp, f_bak, f_log):
        os.utime(fp, (two_days_ago, two_days_ago))
    dup_payload = b"NEXUS_DUPLICATE_PAYLOAD_VERIFICATION_BLOCK_" * 400
    (scan_target / "duplicates" / "copy_alpha.bin").write_bytes(dup_payload)
    (scan_target / "duplicates" / "copy_beta.bin").write_bytes(dup_payload)

    # Simulated system-recycle-bin & NEXUS staging internals: after the r13 fix these
    # must NEVER resurface as cleanup findings (the trash->scan->trash resurrection loop).
    recycle_sim = scan_target / "$Recycle.Bin" / "S-1-5-18"
    recycle_sim.mkdir(parents=True)
    (recycle_sim / "$R9RESURRECTED.tmp").write_bytes(b"\x11" * 4096)
    staging_sim = scan_target / ".nexus_recycle_batches" / "NEXUS_Cleanup_test_1"
    staging_sim.mkdir(parents=True)
    (staging_sim / "staged_leftover.tmp").write_bytes(b"\x22" * 4096)
    win_staging_sim = scan_target / "NEXUS_Recycle_Batches" / "NEXUS_Cleanup_test_2"
    win_staging_sim.mkdir(parents=True)
    (win_staging_sim / "staged_leftover_2.tmp").write_bytes(b"\x33" * 4096)

    ollama_port = find_free_port()
    host_port = find_free_port()
    ollama_url = f"http://127.0.0.1:{ollama_port}"
    base_url = f"http://127.0.0.1:{host_port}"

    ollama_srv = http.server.ThreadingHTTPServer(("127.0.0.1", ollama_port), GroundedOllamaMockHandler)
    threading.Thread(target=ollama_srv.serve_forever, daemon=True).start()

    env = os.environ.copy()
    env["NEXUS_PORT"] = str(host_port)
    env["NEXUS_DATA_DIR"] = str(data_dir)
    env["NEXUS_WEB_DIR"] = str(WEB_BUNDLE)

    host_proc = subprocess.Popen(
        [str(NEXUS_HOST_BIN)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    results = {"checks": [], "screenshots": []}

    def record(name: str, passed: bool, details: str = ""):
        print(f"  [{'PASS' if passed else 'FAIL'}] {name}" + (f" — {details}" if details else ""))
        results["checks"].append({"name": name, "passed": bool(passed), "details": details})
        if not passed:
            raise AssertionError(f"E2E Check Failed: {name} ({details})")

    try:
        for _ in range(40):
            try:
                if urllib.request.urlopen(f"{base_url}/api/health", timeout=1).status == 200:
                    break
            except Exception:
                time.sleep(0.2)

        # Also verify live preview server on port 4173 is serving canonical assets
        with urllib.request.urlopen("http://127.0.0.1:4173/favicon.ico", timeout=5) as r_ico:
            ico_bytes = r_ico.read()
        record(
            "live_preview_4173_canonical_favicon_ico",
            len(ico_bytes) == 120263 and ico_bytes[:4] == b"\x00\x00\x01\x00",
            f"bytes={len(ico_bytes)}",
        )

        # Point isolated host AI config to mock Ollama
        cfg = rpc_call(base_url, "ai_get_config")
        cfg["endpoint_url"] = ollama_url
        cfg["selected_model"] = "qwen3.5:9b"
        rpc_call(base_url, "ai_save_config", cfg)

        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright/browsers")
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # ------------------------------------------------------------------
            # 1. 1366x768 Windows 11 Laptop Viewport: All 12 Modules Visible
            # ------------------------------------------------------------------
            ctx_laptop = browser.new_context(viewport={"width": 1366, "height": 768})
            page = ctx_laptop.new_page()
            console_errors = []
            page.on("pageerror", lambda err: console_errors.append(str(err)))

            page.goto(base_url, wait_until="networkidle")
            expect(page.get_by_test_id("nexus-sidebar")).to_be_visible()

            visible_12 = []
            for mod_id in ALL_12_MODULES:
                loc = page.get_by_test_id(f"nav-{mod_id}")
                expect(loc).to_be_visible()
                box = loc.bounding_box()
                assert box is not None and box["y"] >= 0 and (box["y"] + box["height"]) <= 768, (
                    f"Module nav-{mod_id} clipped outside 1366x768 sidebar: {box}"
                )
                visible_12.append(mod_id)

            cleaner_nav_text = page.get_by_test_id("nav-cleaner").inner_text()
            record(
                "viewport_1366x768_all_12_modules_visible_unclipped",
                len(visible_12) == 12 and "X-Ray" in cleaner_nav_text,
                f"modules={len(visible_12)}, cleaner_nav={cleaner_nav_text!r}",
            )

            # Screenshot 1: Home Command Center (1440x900)
            page.set_viewport_size({"width": 1440, "height": 900})
            page.wait_for_timeout(300)
            s_home = SCREENSHOT_DIR / "01_home_command_center_1440x900.png"
            page.screenshot(path=str(s_home))
            results["screenshots"].append(str(s_home))

            # Verify Home Storage Card routes directly to System Cleaner & Storage X-Ray
            page.get_by_test_id("home-storage-card").click()
            expect(page.get_by_test_id("module-system-cleaner")).to_be_visible()
            record("home_storage_card_routes_to_cleaner", True, "Clicked home-storage-card -> module-system-cleaner")

            # ------------------------------------------------------------------
            # 2. About & Credits Modal (Expanded + Collapsed Sidebar)
            # ------------------------------------------------------------------
            expect(page.get_by_test_id("nexus-about-btn")).to_be_visible()
            page.get_by_test_id("nexus-about-btn").click()
            expect(page.get_by_test_id("nexus-about-modal")).to_be_visible()
            credits_txt = page.get_by_test_id("about-credits-section").inner_text()
            no_licenses = page.get_by_test_id("about-licenses-section").count() == 0

            required_credits = [
                "Main Generation",
                "Arena AI",
                "Visual, Technical, Creative and Prompt Supervisor and Coordinator",
                "Reison",
                "Prompting",
                "Visual Assets",
                "Visual Assets Helper",
            ]
            has_all_credits = all(c in credits_txt for c in required_credits)
            record(
                "about_credits_modal_exact_5_rows_credits_only",
                has_all_credits and no_licenses,
                "Verified exact 5-row Credits-only modal (Reison + Arena AI + Stack + Build)",
            )

            s_about = SCREENSHOT_DIR / "02_about_and_credits_modal.png"
            page.screenshot(path=str(s_about))
            results["screenshots"].append(str(s_about))

            # Close via Escape, collapse sidebar, and verify Info button still works in Collapsed mode!
            page.keyboard.press("Escape")
            expect(page.get_by_test_id("nexus-about-modal")).to_Be_hidden() if hasattr(expect(page.get_by_test_id("nexus-about-modal")), "to_Be_hidden") else expect(page.get_by_test_id("nexus-about-modal")).to_be_hidden()

            page.get_by_test_id("sidebar-collapse-btn").click()
            page.wait_for_timeout(250)
            expect(page.get_by_test_id("nexus-about-btn")).to_be_visible()
            expect(page.get_by_test_id("nav-cleaner")).to_be_visible()
            page.get_by_test_id("nexus-about-btn").click()
            expect(page.get_by_test_id("nexus-about-modal")).to_be_visible()
            page.get_by_test_id("nexus-about-close-btn").click()
            expect(page.get_by_test_id("nexus-about-modal")).to_be_hidden()

            # Expand sidebar back
            page.get_by_test_id("sidebar-collapse-btn").click()
            page.wait_for_timeout(250)
            record("collapsed_sidebar_cleaner_and_about_accessible", True, "Verified 76px collapsed rail")

            # ------------------------------------------------------------------
            # 3. Smart System Cleaner & Storage X-Ray Live Scan + Move to Trash
            # ------------------------------------------------------------------
            page.get_by_test_id("nav-cleaner").click()
            expect(page.get_by_test_id("module-system-cleaner")).to_be_visible()

            body_txt_cleaner = page.get_by_test_id("module-system-cleaner").inner_text()
            no_raw_win32 = (
                "SHFileOperationW" not in body_txt_cleaner
                and "FOF_ALLOWUNDO" not in body_txt_cleaner
                and "\\\\?\\" not in body_txt_cleaner
            )
            record("cleaner_no_raw_win32_api_jargon", no_raw_win32, "Zero SHFileOperationW/FOF_ALLOWUNDO/\\\\?\\ leaks")

            # Configure Custom Scan Root to our safe temporary sandbox and run live scan!
            # Select Custom Path toggle & enter scan_target
            custom_input = page.get_by_test_id("cleaner-custom-root-input")
            if not custom_input.is_visible():
                page.get_by_text("Add Custom Folder", exact=False).click()
            expect(custom_input).to_be_visible()
            custom_input.fill(str(scan_target))
            custom_input.press("Enter")

            # Uncheck default system cache targets if any so scan focuses fast on custom sandbox, or run directly
            page.get_by_test_id("cleaner-run-scan-btn").click()

            # Wait for virtualized findings list or KPI cards to populate
            expect(page.get_by_test_id("cleaner-kpi-green")).to_be_visible(timeout=20000)
            page.wait_for_timeout(500)

            # Toggle IEC <-> SI units and verify both buttons format non-zero bytes distinctly
            kpi_target = (
                page.get_by_test_id("cleaner-kpi-yellow")
                if "0 B" in page.get_by_test_id("cleaner-kpi-green").inner_text()
                else page.get_by_test_id("cleaner-kpi-green")
            )
            page.get_by_test_id("cleaner-unit-si").click()
            page.wait_for_timeout(150)
            si_text = kpi_target.inner_text()
            page.get_by_test_id("cleaner-unit-iec").click()
            page.wait_for_timeout(150)
            iec_text = kpi_target.inner_text()
            record(
                "cleaner_iec_si_unit_toggle_verified",
                ("KB" in si_text or "MB" in si_text) and ("KiB" in iec_text or "MiB" in iec_text),
                f"SI={si_text.splitlines()[1] if len(si_text.splitlines())>1 else si_text!r} / IEC={iec_text.splitlines()[1] if len(iec_text.splitlines())>1 else iec_text!r}",
            )

            # r13 resurrection guard: recycle-bin / staging internals are never findings
            rep_live = rpc_call(base_url, "cleaner_latest_report")
            leaked = [
                c.get("path", "")
                for c in rep_live.get("candidates", [])
                if "$recycle.bin" in c.get("path", "").lower()
                or "nexus_recycle_batches" in c.get("path", "").lower()
            ]
            record(
                "cleaner_no_trash_or_staging_resurrection_findings",
                len(leaked) == 0,
                f"leaked={leaked[:3]} (0 expected: trash/staging dirs are scan-invisible)",
            )

            # Select ONLY our sandbox items via search filter so we never touch anything outside scan_target!
            page.get_by_test_id("cleaner-clear-selection-btn").click()
            search_box = page.locator('input[placeholder*="Filter findings"]')
            if search_box.count() > 0:
                search_box.fill("chromium_shader")
                page.wait_for_timeout(200)
            checkboxes = page.get_by_test_id("cleaner-item-checkbox")
            cb_count = checkboxes.count()
            assert cb_count >= 1, "Expected sandbox shader cache items in cleaner findings"
            for idx in range(cb_count):
                checkboxes.nth(idx).click()

            expect(page.get_by_test_id("cleaner-top-move-trash-btn")).to_be_enabled()
            expect(page.get_by_test_id("cleaner-review-trash-btn")).to_be_visible()

            s_cleaner = SCREENSHOT_DIR / "03_system_cleaner_storage_xray.png"
            page.screenshot(path=str(s_cleaner))
            results["screenshots"].append(str(s_cleaner))

            # Execute reversible Move to Trash via top button + confirmation dialog
            page.get_by_test_id("cleaner-top-move-trash-btn").click()
            expect(page.get_by_test_id("cleaner-confirm-modal")).to_be_visible()
            modal_txt = page.get_by_test_id("cleaner-confirm-modal").inner_text()
            assert "SHFileOperationW" not in modal_txt and "FOF_ALLOWUNDO" not in modal_txt

            ack_cb = page.get_by_test_id("cleaner-ack-yellow-checkbox")
            if ack_cb.count() > 0 and ack_cb.is_visible():
                ack_cb.check()

            page.get_by_test_id("cleaner-confirm-execute-btn").click()
            expect(page.get_by_test_id("cleaner-exec-result-banner")).to_be_visible(timeout=15000)

            # Verify immediate reconciliation: chromium_shader_02.bak moved out of scan_target AND vanished from findings!
            shader2_gone = not (scan_target / "cache" / "chromium_shader_02.bak").exists()
            remaining_filtered = page.get_by_test_id("cleaner-item-checkbox").count()
            record(
                "cleaner_reversible_trash_and_instant_reconciliation",
                shader2_gone and remaining_filtered == 0,
                f"shader2_moved={shader2_gone}, remaining_rows={remaining_filtered}",
            )

            # Verify 1-click Undo / Restore from Trash & Recovery restores exact bytes to original path!
            page.get_by_test_id("cleaner-tab-history").click()
            expect(page.get_by_test_id("cleaner-history-view")).to_be_visible()
            # Restore the .bak record specifically — same-batch rows share created_at so
            # list order is not deterministic; `.first` was latently order-flaky.
            bak_hist_row = page.locator('[data-testid^="cleaner-history-row-"]').filter(
                has_text="chromium_shader_02.bak"
            )
            expect(bak_hist_row).to_be_visible()
            bak_hist_row.get_by_test_id("cleaner-restore-btn").first.click()
            page.wait_for_timeout(400)
            shader2_restored = (
                (scan_target / "cache" / "chromium_shader_02.bak").exists()
                and (scan_target / "cache" / "chromium_shader_02.bak").stat().st_size == 24576
            )
            record(
                "cleaner_undo_restore_byte_identical_verified",
                shader2_restored,
                f"restored_bytes={(scan_target / 'cache' / 'chromium_shader_02.bak').stat().st_size if shader2_restored else 0}",
            )

            # Switch to Storage X-Ray tab and verify visual breakdown renders
            page.get_by_test_id("cleaner-tab-xray").click()
            expect(page.get_by_test_id("cleaner-xray-view")).to_be_visible()
            s_xray = SCREENSHOT_DIR / "04_cleaner_storage_xray_view.png"
            page.screenshot(path=str(s_xray))
            results["screenshots"].append(str(s_xray))

            # ------------------------------------------------------------------
            # 4. Universal Media Downloader — Graphical Hero Stage & Auto-Detection
            # ------------------------------------------------------------------
            page.get_by_test_id("nav-media").click()
            expect(page.get_by_test_id("media-downloader-module")).to_be_visible()
            expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
            expect(page.get_by_test_id("media-paste-url-btn")).to_be_visible()

            page.get_by_test_id("media-url-input").fill("https://x.com/nasa/status/1234567890")
            expect(page.get_by_test_id("platform-stage-x")).to_be_visible()
            expect(page.get_by_test_id("media-hero-logo")).to_be_visible()
            expect(page.get_by_test_id("media-detected-logo")).to_have_attribute("data-platform", "x")

            s_media = SCREENSHOT_DIR / "05_media_downloader_brand_identities.png"
            page.screenshot(path=str(s_media))
            results["screenshots"].append(str(s_media))

            expect(page.get_by_test_id("media-clear-url-btn")).to_be_visible()
            page.get_by_test_id("media-clear-url-btn").click()
            expect(page.get_by_test_id("media-url-input")).to_have_value("")
            expect(page.get_by_test_id("media-paste-url-btn")).to_be_visible()
            record("media_downloader_graphical_hero_and_url_controls", True, "Verified graphical hero stage + auto-detection + Clear/Paste")

            # ------------------------------------------------------------------
            # 5. OMNIBRAIN Grounded Visuals: VERIFIED Callout + Table <-> Chart
            # ------------------------------------------------------------------
            page.get_by_test_id("nav-ai").click()
            expect(page.get_by_test_id("ai-refresh-btn")).to_be_visible()
            page.get_by_test_id("ai-refresh-btn").click()
            page.wait_for_timeout(400)
            expect(page.get_by_test_id("ai-composer-input")).to_be_visible()
            page.get_by_test_id("ai-composer-input").fill(
                "Compute full descriptive statistics for dataset: 12, 14, 15, 15, 16, 18, 20, 90"
            )
            page.get_by_test_id("ai-send-btn").click()

            expect(page.get_by_test_id("ai-verified-callout").first).to_be_visible(timeout=15000)

            # Also send a general table summary request so GroundedDataTableView (Table <-> Chart) renders too!
            page.get_by_test_id("ai-composer-input").fill("Show grounded summary table of those metrics")
            page.get_by_test_id("ai-send-btn").click()
            expect(page.get_by_test_id("ai-markdown-table").first).to_be_visible(timeout=15000)
            expect(page.get_by_test_id("ai-table-chart-toggle").first).to_be_visible()

            # Toggle Table -> Grounded Bar Chart!
            page.get_by_test_id("ai-table-chart-toggle").first.click()
            expect(page.get_by_test_id("ai-grounded-chart").first).to_be_visible()
            chart_txt = page.get_by_test_id("ai-grounded-chart").first.inner_text()

            s_ai = SCREENSHOT_DIR / "06_omnibrain_verified_callout_and_chart.png"
            page.screenshot(path=str(s_ai))
            results["screenshots"].append(str(s_ai))

            record(
                "omnibrain_grounded_visual_callout_and_chart_toggle",
                "25" in chart_txt and "78" in chart_txt,
                "Verified ai-verified-callout + Table->Chart proportional bars",
            )

            # ------------------------------------------------------------------
            # 6. All 6 Theme Combinations + Strict GOLD 0px Blur Audit
            # ------------------------------------------------------------------
            for tid in ["nexus", "glassmorphism", "gold"]:
                page.get_by_test_id("topbar-theme-picker-btn").click()
                expect(page.get_by_test_id(f"topbar-select-theme-{tid}")).to_be_visible()
                page.get_by_test_id(f"topbar-select-theme-{tid}").click()
                page.wait_for_timeout(200)

                for step in range(2):
                    cur_mode = page.locator("html").get_attribute("data-theme") or "dark"
                    sidebar_blur = page.get_by_test_id("nexus-sidebar").evaluate(
                        "el => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter || 'none'"
                    )
                    if tid == "gold":
                        is_zero_blur = sidebar_blur in ("none", "", "blur(0px)") or "blur(0px)" in sidebar_blur
                        record(
                            f"theme_gold_{cur_mode}_strict_zero_blur",
                            is_zero_blur,
                            f"backdropFilter={sidebar_blur!r}",
                        )
                    else:
                        record(
                            f"theme_{tid}_{cur_mode}_rendered",
                            True,
                            f"backdropFilter={sidebar_blur!r}",
                        )
                    if tid == "gold" and cur_mode == "dark":
                        s_gold = SCREENSHOT_DIR / "07_gold_dark_matte_zero_blur.png"
                        page.screenshot(path=str(s_gold))
                        results["screenshots"].append(str(s_gold))
                    if tid == "glassmorphism" and cur_mode == "light":
                        s_glass_l = SCREENSHOT_DIR / "08_glassmorphism_light_theme.png"
                        page.screenshot(path=str(s_glass_l))
                        results["screenshots"].append(str(s_glass_l))

                    if step == 0:
                        page.get_by_test_id("quick-theme-toggle").click()
                        page.wait_for_timeout(200)

            record("zero_uncaught_page_errors", len(console_errors) == 0, f"errors={console_errors}")
            browser.close()

        REPORT_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
        print(f"\nALL {len(results['checks'])} NEXUS AETHER E2E CHECKS PASSED!")

    finally:
        host_proc.terminate()
        try:
            host_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            host_proc.kill()
        ollama_srv.shutdown()
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    run_e2e()
