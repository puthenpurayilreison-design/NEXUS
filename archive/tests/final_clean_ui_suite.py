#!/usr/bin/env python3
"""
NEXUS — Final Clean UI & Universal Downloader Refinement Acceptance Suite.
Verifies:
1. PC Analyzer essential-only main screen + honest sensor handling + secondary diagnostics toggle.
2. Storage X-Ray clear overview (Total/Used/Available, single category breakdown, largest folders/files,
   content-verified SHA-256 duplicates vs filename-only non-duplicates, optional technical details).
3. Universal Media Downloader exact 5 supplied platform logo assets (byte-identical SHA-256 + natural
   dimensions + preserved 1:1 aspect ratio + zero layout shift + all 11 mandatory URL patterns +
   progressive typing, switching, clearing, mixed-case preservation, lookalike & path/query rejection).
4. All 6 NEXUS theme combinations (3 palettes x Dark/Light).
"""

import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


PROJECT_ROOT = Path("/home/user/NEXUS")
WEB_BUNDLE = PROJECT_ROOT / "application" / "frontend" / "web-bundle"
NEXUS_HOST_BIN = PROJECT_ROOT / "application" / "backend" / "target" / "release" / "nexus-host"
SCREENSHOT_DIR = PROJECT_ROOT / "verification" / "final_clean_ui_screenshots"
REPORT_PATH = PROJECT_ROOT / "verification" / "final_clean_ui_report.json"

SUPPLIED_UPLOADS = {
    "youtube": ("/home/user/NEXUS/application/frontend/public/platforms/youtube.png", 512, 512),
    "tiktok": ("/home/user/NEXUS/application/frontend/public/platforms/tiktok.png", 512, 512),
    "instagram": ("/home/user/NEXUS/application/frontend/public/platforms/instagram.png", 512, 512),
    "facebook": ("/home/user/NEXUS/application/frontend/public/platforms/facebook.png", 512, 512),
    "x": ("/home/user/NEXUS/application/frontend/public/platforms/x.png", 512, 512),
}


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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


def run_suite():
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    tmp_root = Path(tempfile.mkdtemp(prefix="nexus_clean_ui_", dir="/var/tmp"))
    data_dir = tmp_root / "data"
    scan_dir = tmp_root / "xray_sandbox"
    data_dir.mkdir(parents=True)
    (scan_dir / "Projects").mkdir(parents=True)
    (scan_dir / "MediaArchive").mkdir(parents=True)
    (scan_dir / "Backups").mkdir(parents=True)

    # Create real files for Storage X-Ray:
    # - Large file (>= 64 KiB)
    (scan_dir / "MediaArchive" / "render_master_4k.mp4").write_bytes(b"V" * 180_000)
    (scan_dir / "Projects" / "dataset_bundle.zip").write_bytes(b"Z" * 110_000)

    # - True content-identical SHA-256 duplicate pair (>= 32 KiB)
    identical_bytes = b"NEXUS_SHA256_VERIFIED_CONTENT_BLOCK_" * 1400
    (scan_dir / "Backups" / "report_final_v1.pdf").write_bytes(identical_bytes)
    (scan_dir / "Projects" / "report_final_copy.pdf").write_bytes(identical_bytes)

    # - Same filename in two folders with DIFFERENT content (must NOT be flagged as duplicate!)
    (scan_dir / "Backups" / "notes_same_name.bin").write_bytes(b"A" * 48_000)
    (scan_dir / "Projects" / "notes_same_name.bin").write_bytes(b"B" * 48_000)

    aged = time.time() - 172800
    for p in scan_dir.rglob("*"):
        if p.is_file():
            os.utime(p, (aged, aged))

    host_port = find_free_port()
    base_url = f"http://127.0.0.1:{host_port}"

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
            raise AssertionError(f"Check failed: {name} ({details})")

    try:
        for _ in range(40):
            try:
                if urllib.request.urlopen(f"{base_url}/api/health", timeout=1).status == 200:
                    break
            except Exception:
                time.sleep(0.2)

        # 0. Verify all 5 served PNG assets are byte-for-byte identical to the supplied uploads
        for key, (upload_path, _, _) in SUPPLIED_UPLOADS.items():
            expected_sha = sha256_bytes(Path(upload_path).read_bytes())
            with urllib.request.urlopen(f"{base_url}/platforms/{key}.png", timeout=5) as r:
                served_bytes = r.read()
            actual_sha = sha256_bytes(served_bytes)
            record(
                f"served_logo_byte_identical_{key}",
                actual_sha == expected_sha,
                f"sha256={actual_sha[:16]}… ({len(served_bytes)} bytes)",
            )

        snap_rpc = rpc_call(base_url, "analyzer_snapshot")

        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright/browsers")
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            console_errors = []
            page.on("pageerror", lambda err: console_errors.append(str(err)))

            page.goto(base_url, wait_until="networkidle")

            # ==================================================================
            # 1. PC ANALYZER — ESSENTIAL INFORMATION ONLY
            # ==================================================================
            page.get_by_test_id("nav-analyzer").click()
            expect(page.get_by_test_id("pc-analyzer-module")).to_be_visible()
            expect(page.get_by_test_id("analyzer-essential-overview")).to_be_visible()

            for panel_id in [
                "analyzer-cpu-panel",
                "analyzer-gpu-panel",
                "analyzer-ram-panel",
                "analyzer-storage-panel",
                "analyzer-system-panel",
            ]:
                expect(page.get_by_test_id(panel_id)).to_be_visible()

            # Ensure decorative graphs, 10-tab bar, System DNA duplicate card, and process table are absent on main screen
            main_txt = page.get_by_test_id("pc-analyzer-module").inner_text()
            no_clutter_on_main = (
                "Live Subsystem Telemetry Stream" not in main_txt
                and "System DNA Summary" not in main_txt
                and "Top Active Processes" not in main_txt
                and page.get_by_test_id("analyzer-tab-motherboard").count() == 0
            )
            record(
                "pc_analyzer_main_screen_clutter_removed",
                no_clutter_on_main,
                "Only CPU, GPU, RAM, Storage, and System shown on main screen",
            )

            # Honest temperature verification against real backend snapshot
            cpu_temp_rpc = snap_rpc["cpu"]["temperature_celsius"]
            gpu_temp_rpc = snap_rpc["gpu"]["temperature_celsius"]
            cpu_temp_dom = page.get_by_test_id("analyzer-cpu-temperature").count()
            gpu_temp_dom = page.get_by_test_id("analyzer-gpu-temperature").count()
            record(
                "pc_analyzer_honest_sensor_temperatures",
                (cpu_temp_dom == (1 if cpu_temp_rpc is not None else 0))
                and (gpu_temp_dom == (1 if gpu_temp_rpc is not None else 0)),
                f"cpu_temp={cpu_temp_rpc}, gpu_temp={gpu_temp_rpc}",
            )

            # Screenshot PC Analyzer main view
            s_pc = SCREENSHOT_DIR / "01_pc_analyzer_essential_main.png"
            page.screenshot(path=str(s_pc))
            results["screenshots"].append(str(s_pc))

            # Verify secondary Advanced Diagnostics view works on demand and returns cleanly
            page.get_by_test_id("analyzer-advanced-toggle").click()
            expect(page.get_by_test_id("analyzer-tab-processor")).to_be_visible()
            page.get_by_test_id("analyzer-advanced-toggle").click()
            expect(page.get_by_test_id("analyzer-essential-overview")).to_be_visible()
            record("pc_analyzer_secondary_diagnostics_toggle", True, "Toggled Advanced -> Essential cleanly")

            # ==================================================================
            # 2. STORAGE X-RAY — CLEAR STORAGE OVERVIEW
            # ==================================================================
            page.get_by_test_id("nav-cleaner").click()
            expect(page.get_by_test_id("module-system-cleaner")).to_be_visible()

            # Scan our controlled sandbox directory only for fast, deterministic verification
            checkboxes_scope = page.get_by_test_id("cleaner-workflow-banner").locator("input[type='checkbox']")
            # Uncheck Temp & Caches (0) and Downloads (1), keep SHA-256 Duplicates (2) checked
            if checkboxes_scope.nth(0).is_checked():
                checkboxes_scope.nth(0).uncheck()
            if checkboxes_scope.nth(1).is_checked():
                checkboxes_scope.nth(1).uncheck()
            if not checkboxes_scope.nth(2).is_checked():
                checkboxes_scope.nth(2).check()

            custom_in = page.get_by_test_id("cleaner-custom-root-input")
            custom_in.fill(str(scan_dir))
            page.get_by_test_id("cleaner-run-scan-btn").click()

            # Wait for scan completion
            expect(page.get_by_test_id("cleaner-run-scan-btn")).to_be_visible(timeout=20000)
            page.get_by_test_id("cleaner-tab-xray").click()
            expect(page.get_by_test_id("cleaner-xray-view")).to_be_visible()

            # Ensure 4 cleanup KPI cards are NOT duplicated onto Storage X-Ray
            expect(page.get_by_test_id("cleaner-kpi-green")).to_have_count(0)

            # Verify capacity summary, single category breakdown, largest folders & files, and verified duplicates
            expect(page.get_by_test_id("xray-capacity-summary")).to_be_visible()
            expect(page.get_by_test_id("xray-total-capacity")).to_be_visible()
            expect(page.get_by_test_id("xray-used-space")).to_be_visible()
            expect(page.get_by_test_id("xray-available-space")).to_be_visible()
            expect(page.get_by_test_id("xray-usage-breakdown")).to_be_visible()
            expect(page.get_by_test_id("xray-largest-folders")).to_be_visible()
            expect(page.get_by_test_id("xray-largest-files")).to_be_visible()
            expect(page.get_by_test_id("xray-verified-duplicates")).to_be_visible()

            dup_txt = page.get_by_test_id("xray-verified-duplicates").inner_text()
            largest_txt = page.get_by_test_id("xray-largest-files").inner_text()
            record(
                "storage_xray_content_verified_duplicates_and_largest_files",
                ("report_final" in dup_txt)
                and ("notes_same_name.bin" not in dup_txt)
                and ("render_master_4k.mp4" in largest_txt),
                "Verified SHA-256 duplicate shown while same-name different-content file excluded",
            )

            # Secondary technical details hidden by default, shown on click
            expect(page.get_by_test_id("xray-technical-details")).to_have_count(0)
            s_xray = SCREENSHOT_DIR / "02_storage_xray_clean_overview.png"
            page.screenshot(path=str(s_xray))
            results["screenshots"].append(str(s_xray))

            page.get_by_test_id("xray-technical-details-toggle").click()
            expect(page.get_by_test_id("xray-technical-details")).to_be_visible()
            page.get_by_test_id("xray-technical-details-toggle").click()
            expect(page.get_by_test_id("xray-technical-details")).to_have_count(0)
            record("storage_xray_optional_technical_details_toggle", True, "Verified secondary details hidden by default")

            # ==================================================================
            # 3. UNIVERSAL MEDIA DOWNLOADER — AUTOMATIC PLATFORM LOGO & STRICT PARSING
            # ==================================================================
            page.get_by_test_id("nav-media").click()
            expect(page.get_by_test_id("media-downloader-module")).to_be_visible()
            page.wait_for_timeout(250)
            url_input = page.get_by_test_id("media-url-input")
            inspect_btn = page.get_by_test_id("media-inspect-btn")

            # Empty input -> neutral "Paste any link..." hero stage ready + capture baseline geometry for zero-layout-shift check
            expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("Paste any link...")
            expect(page.get_by_test_id("media-neutral-logo-constellation")).to_be_visible()
            expect(page.get_by_test_id("media-detected-logo")).to_have_count(0)
            base_input_box = url_input.bounding_box()
            base_btn_box = inspect_btn.bounding_box()

            s_media_idle = SCREENSHOT_DIR / "03_media_downloader_neutral_idle.png"
            page.screenshot(path=str(s_media_idle))
            results["screenshots"].append(str(s_media_idle))

            # All 11 mandatory URL cases + naturalWidth/Height & 1:1 aspect ratio & zero layout shift!
            mandatory_ui_cases = [
                ("youtube.com/", "youtube"),
                ("www.youtube.com/", "youtube"),
                ("youtu.be/", "youtube"),
                ("tiktok.com/", "tiktok"),
                ("www.tiktok.com/", "tiktok"),
                ("instagram.com/", "instagram"),
                ("www.instagram.com/", "instagram"),
                ("facebook.com/", "facebook"),
                ("www.facebook.com/", "facebook"),
                ("x.com/", "x"),
                ("twitter.com/", "x"),
            ]

            captured_platforms = set()
            for raw_u, expected_plat in mandatory_ui_cases:
                url_input.fill(raw_u)
                logo_el = page.get_by_test_id("media-detected-logo")
                expect(logo_el).to_be_visible()
                expect(logo_el).to_have_attribute("data-platform", expected_plat)
                # r17 Phase-1 hardening: the AnimatePresence stage swap keeps
                # animating after visibility; measure geometry only after the
                # transition settles (same class as the r16 900 ms lesson and
                # the apex credits-modal fix).
                page.wait_for_timeout(350)
                # Ensure user's input was NEVER rewritten
                assert url_input.input_value() == raw_u, f"Input mutated: {url_input.input_value()!r} != {raw_u!r}"

                # Verify exact supplied PNG natural dimensions & 1:1 rendered slot geometry + zero layout shift
                img_metrics = logo_el.locator("img").evaluate(
                    """img => ({
                        complete: img.complete,
                        naturalWidth: img.naturalWidth,
                        naturalHeight: img.naturalHeight,
                        src: img.getAttribute('src')
                    })"""
                )
                _, exp_w, exp_h = SUPPLIED_UPLOADS[expected_plat]
                assert (
                    img_metrics["complete"]
                    and img_metrics["naturalWidth"] == exp_w
                    and img_metrics["naturalHeight"] == exp_h
                ), f"Unexpected logo image metrics for {expected_plat}: {img_metrics}"

                slot_box = logo_el.bounding_box()
                cur_input_box = url_input.bounding_box()
                cur_btn_box = inspect_btn.bounding_box()
                assert abs(slot_box["width"] - slot_box["height"]) < 0.5, f"Aspect distorted: {slot_box}"
                for k in ("x", "y", "width", "height"):
                    assert abs(cur_input_box[k] - base_input_box[k]) < 0.5, f"Input shifted: {cur_input_box} vs {base_input_box}"
                    assert abs(cur_btn_box[k] - base_btn_box[k]) < 0.5, f"Button shifted: {cur_btn_box} vs {base_btn_box}"

                if expected_plat not in captured_platforms:
                    captured_platforms.add(expected_plat)
                    sp = SCREENSHOT_DIR / f"04_media_logo_{expected_plat}.png"
                    page.screenshot(path=str(sp))
                    results["screenshots"].append(str(sp))

            record(
                "media_all_11_mandatory_urls_exact_logos_zero_layout_shift",
                len(captured_platforms) == 5,
                "All 11 URL patterns matched exact supplied PNGs with 0px layout shift",
            )

            # Progressive typing & slash-required check across ALL 5 platforms:
            # Bare domain WITHOUT `/` must stay neutral ("Paste any link...", no logo, Inspect disabled)
            # and activate ONLY once `/` is appended!
            for bare_domain, expected_plat in [
                ("youtube.com", "youtube"),
                ("tiktok.com", "tiktok"),
                ("instagram.com", "instagram"),
                ("facebook.com", "facebook"),
                ("x.com", "x"),
                ("https://www.youtube.com", "youtube"),
                ("https://instagram.com", "instagram"),
            ]:
                url_input.fill("")
                url_input.type(bare_domain, delay=5)
                expect(page.get_by_test_id("media-detected-logo")).to_have_count(0)
                expect(page.get_by_test_id("media-url-neutral-icon")).to_be_visible()
                expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
                expect(page.get_by_test_id("media-hero-title")).to_have_text("Paste any link...")
                expect(page.get_by_test_id("media-inspect-btn")).to_be_disabled()

                # Append `/` -> platform logo, hero stage, and Inspect button activate immediately!
                url_input.type("/", delay=5)
                expect(page.get_by_test_id("media-detected-logo")).to_have_attribute("data-platform", expected_plat)
                expect(page.get_by_test_id(f"platform-stage-{expected_plat}")).to_be_visible()
                expect(page.get_by_test_id("media-inspect-btn")).to_be_enabled()

            record(
                "media_progressive_typing_detection",
                True,
                "All 5 platforms stay neutral without `/` and activate immediately once `/` is added",
            )

            # Mixed-case URL check (must recognize logo AND preserve exact user casing)
            mixed_url = "  HTTPS://WWW.INSTAGRAM.COM/Reel/C999/  "
            url_input.fill(mixed_url)
            expect(page.get_by_test_id("media-detected-logo")).to_have_attribute("data-platform", "instagram")
            assert url_input.input_value() == mixed_url
            record("media_mixed_case_recognized_and_input_unmodified", True, f"preserved={url_input.input_value()!r}")

            # Clear button resets URL input AND hero stage cleanly back to neutral "Paste any link..."
            page.get_by_test_id("media-clear-url-btn").click()
            expect(url_input).to_have_value("")
            expect(page.get_by_test_id("media-detected-logo")).to_have_count(0)
            expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("Paste any link...")
            record("media_clear_resets_immediately_to_neutral", True)

            # Unknown valid domain, deceptive lookalikes, and path/query occurrences MUST stay neutral
            negative_ui_urls = [
                "https://vimeo.com/123456789",
                "youtube.com.example.org",
                "https://youtube.com.example.org/watch?v=1",
                "https://tiktok.com.evil.net/@u/video/1",
                "https://example.org/youtube.com/watch?v=1",
                "https://example.org/?redirect=https://www.facebook.com/watch?v=1",
                "https://example.org/#https://x.com/user/status/1",
            ]
            for neg_u in negative_ui_urls:
                url_input.fill(neg_u)
                expect(page.get_by_test_id("media-url-neutral-icon")).to_be_visible()
                expect(page.get_by_test_id("media-detected-logo")).to_have_count(0)
            record(
                "media_rejects_unknown_lookalike_and_path_query_urls",
                True,
                f"Verified {len(negative_ui_urls)} negative/spoof URLs stay neutral",
            )

            # ==================================================================
            # 4. ALL 6 NEXUS THEME COMBINATIONS (3 PALETTES x DARK/LIGHT)
            # ==================================================================
            url_input.fill("https://x.com/nasa/status/12345")
            expect(page.get_by_test_id("media-detected-logo")).to_have_attribute("data-platform", "x")

            for tid in ["nexus", "glassmorphism", "gold"]:
                page.get_by_test_id("topbar-theme-picker-btn").click()
                page.get_by_test_id(f"topbar-select-theme-{tid}").click()
                page.wait_for_timeout(180)
                for step in range(2):
                    mode = page.locator("html").get_attribute("data-theme") or "dark"
                    expect(page.get_by_test_id("media-detected-logo")).to_be_visible()
                    if (tid == "nexus" and mode == "light") or (tid == "gold" and mode == "dark"):
                        st = SCREENSHOT_DIR / f"05_theme_{tid}_{mode}_media_x.png"
                        page.screenshot(path=str(st))
                        results["screenshots"].append(str(st))
                    record(f"theme_combo_{tid}_{mode}_clean", True)
                    if step == 0:
                        page.get_by_test_id("quick-theme-toggle").click()
                        page.wait_for_timeout(180)

            record("zero_page_errors", len(console_errors) == 0, f"errors={console_errors}")
            browser.close()

        REPORT_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
        print(f"\nALL {len(results['checks'])} FINAL CLEAN UI & UNIVERSAL DOWNLOADER CHECKS PASSED!")
    finally:
        host_proc.terminate()
        try:
            host_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            host_proc.kill()
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    run_suite()
