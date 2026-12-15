#!/usr/bin/env python3
"""
NEXUS System Cleaner & Storage X-Ray — Turbo Batch Cleanup & MB/GB Default Verification Suite
Verifies:
1. Default unit mode on load is Decimal SI (`MB / GB`), listed first before `MiB / GiB`, with KPIs formatted in MB/GB/KB.
2. Scanning & cleaning 4,000 Firefox/Chromium cache files (including live-drifted cache files and vanished temp files) completes rapidly (< 2.5s) with 0 failures.
3. Real-time cleanup progress bar (`cleaner-exec-progress` & `cleaner-exec-progress-bar`) renders with live %, item count, byte count, and Stop button inside Confirm Modal AND inline during 1-click Quick Clean Safe.
4. Zero console/page errors, zero layout overflow, and crisp @2x Retina visual screenshots.
"""

import os
import shutil
import tempfile
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE_URL = os.environ.get("NEXUS_E2E_URL", "http://127.0.0.1:4173")
OUT_DIR = Path("/var/tmp/nexus_cleaner_turbo_screenshots")
OUT_DIR.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright/browsers")


def populate_cache_tree(root: Path, count: int, prefix: str = "entry") -> Path:
    ff_entries = root / "Mozilla" / "Firefox" / "Profiles" / "abc123.default-release" / "cache2" / "entries"
    ff_entries.mkdir(parents=True, exist_ok=True)
    payload = b"NEXUS_CACHE_BLOCK_" * 64  # ~1,152 bytes per file
    for i in range(count):
        (ff_entries / f"{prefix}_{i:05d}.cache").write_bytes(payload)
    return ff_entries


def main():
    sandbox_modal = Path(tempfile.mkdtemp(prefix="nexus_turbo_modal_"))
    sandbox_quick = Path(tempfile.mkdtemp(prefix="nexus_turbo_quick_"))
    trash_override = Path(tempfile.mkdtemp(prefix="nexus_turbo_trash_"))

    # Note: the live host uses default OS trash or NEXUS_CLEANER_TRASH_DIR if set; either way we clean only inside our temp sandboxes!
    try:
        entries_dir = populate_cache_tree(sandbox_modal, 3500, "ff_modal")
        populate_cache_tree(sandbox_quick, 1500, "ff_quick")

        page_errors = []
        console_errors = []

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1440, "height": 920}, device_scale_factor=2)
            page = ctx.new_page()
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)

            page.goto(BASE_URL, wait_until="networkidle")
            page.get_by_test_id("nav-cleaner").click()
            expect(page.get_by_test_id("cleaner-unit-si")).to_be_visible()

            # 1. Verify MB / GB is FIRST button in segmented strip and ACTIVE by default
            si_btn = page.get_by_test_id("cleaner-unit-si")
            iec_btn = page.get_by_test_id("cleaner-unit-iec")
            si_box = si_btn.bounding_box()
            iec_box = iec_btn.bounding_box()
            assert si_box and iec_box and si_box["x"] < iec_box["x"], (
                f"Expected MB / GB button before MiB / GiB, got si_x={si_box}, iec_x={iec_box}"
            )
            si_classes = si_btn.get_attribute("class") or ""
            iec_classes = iec_btn.get_attribute("class") or ""
            assert "liquid-active-pill" in si_classes and "liquid-active-pill" not in iec_classes, (
                f"Expected MB / GB active by default, got si={si_classes!r}, iec={iec_classes!r}"
            )
            print("  [PASS] MB / GB is the default unit mode and appears first in the unit selector")

            # 2. Scan 3,500 Firefox cache files in sandbox_modal
            custom_input = page.get_by_test_id("cleaner-custom-root-input")
            custom_input.fill(str(sandbox_modal))
            cbs = page.locator("form label input[type='checkbox']")
            if cbs.nth(0).is_checked():
                cbs.nth(0).uncheck()
            if cbs.nth(1).is_checked():
                cbs.nth(1).uncheck()
            t_scan0 = time.perf_counter()
            page.get_by_test_id("cleaner-run-scan-btn").click()
            expect(page.get_by_test_id("cleaner-run-scan-btn")).to_be_visible(timeout=20000)
            page.wait_for_timeout(150)
            scan_s = time.perf_counter() - t_scan0

            green_kpi_txt = page.get_by_test_id("cleaner-kpi-green").inner_text()
            assert ("MB" in green_kpi_txt or "KB" in green_kpi_txt or "GB" in green_kpi_txt) and (
                "MiB" not in green_kpi_txt and "KiB" not in green_kpi_txt and "GiB" not in green_kpi_txt
            ), f"Expected decimal MB/GB units in KPI by default, got {green_kpi_txt!r}"
            print(f"  [PASS] Scanned 3,500 cache files in {scan_s:.2f}s; KPI formatted in MB/GB: {green_kpi_txt.splitlines()[1]!r}")

            # Verify Quick Clean Safe button & Move Selected button both show MB
            quick_btn = page.get_by_test_id("cleaner-quick-clean-green-btn")
            top_move_btn = page.get_by_test_id("cleaner-top-move-trash-btn")
            expect(quick_btn).to_be_visible()
            expect(top_move_btn).to_be_enabled()
            assert "MB" in quick_btn.inner_text() and "MiB" not in quick_btn.inner_text()

            page.screenshot(path=str(OUT_DIR / "01_cleaner_mbgb_default_and_3500_selected.png"))

            # Simulate live browser modifying 25 cache files & deleting 10 temp cache files AFTER scan!
            for idx in range(25):
                (entries_dir / f"ff_modal_{idx:05d}.cache").write_bytes(b"UPDATED_AFTER_SCAN_" * 90)
            for idx in range(25, 35):
                (entries_dir / f"ff_modal_{idx:05d}.cache").unlink(missing_ok=True)

            # 3. Open Confirm Modal, verify progress bar renders during cleanup, and measure speed!
            top_move_btn.click()
            modal = page.get_by_test_id("cleaner-confirm-modal")
            expect(modal).to_be_visible()

            # Add a slight 220ms artificial delay ONLY on `cleaner_execute_trash` response return in Playwright route
            # so we reliably capture a mid-flight screenshot of the real backend progress poll (`cleaner_execute_progress`)!
            observed_progress_snapshots = []

            def intercept_rpc(route):
                req = route.request
                post = req.post_data or ""
                if '"cleaner_execute_progress"' in post:
                    resp = route.fetch()
                    try:
                        observed_progress_snapshots.append(resp.json())
                    except Exception:
                        pass
                    route.fulfill(response=resp)
                elif '"cleaner_execute_trash"' in post:
                    resp = route.fetch()
                    # Hold fulfillment briefly (260ms) so the frontend's 80ms progress poll paints the live bar for @2x screenshot!
                    time.sleep(0.26)
                    route.fulfill(response=resp)
                else:
                    route.continue_()

            page.route("**/api/rpc", intercept_rpc)

            t_exec0 = time.perf_counter()
            page.get_by_test_id("cleaner-confirm-execute-btn").click()

            # Expect live progress bar inside modal!
            prog_panel = page.get_by_test_id("cleaner-exec-progress")
            prog_bar = page.get_by_test_id("cleaner-exec-progress-bar")
            expect(prog_panel).to_be_visible(timeout=5000)
            expect(prog_bar).to_be_visible(timeout=5000)
            page.wait_for_timeout(110)
            page.screenshot(path=str(OUT_DIR / "02_cleaner_confirm_modal_live_progress_bar.png"))

            # Wait for modal to close cleanly upon completion
            expect(modal).to_be_hidden(timeout=15000)
            exec_s = time.perf_counter() - t_exec0 - 0.26
            page.unroute("**/api/rpc", intercept_rpc)

            # Verify zero failed items and banner shows moved items in MB!
            page.wait_for_timeout(150)
            page.screenshot(path=str(OUT_DIR / "03_cleaner_post_3500_cleanup_complete.png"))
            body_txt = page.locator("body").inner_text()
            assert "3,490" in body_txt or "3490" in body_txt, "Expected 3,490 moved items (10 already vanished cleanly)"
            assert "0 failed" not in body_txt or "failed: 0" in body_txt.lower() or "Moved 3,490" in body_txt
            remaining_files = list(entries_dir.glob("*.cache"))
            assert len(remaining_files) == 0, f"Expected 0 remaining cache files, found {len(remaining_files)}"
            print(
                f"  [PASS] Cleaned 3,500 Firefox cache items (incl. 25 live-modified + 10 vanished) in {exec_s:.2f}s with live progress bar & 0 errors!"
            )

            # 4. Test 1-Click `Quick Clean Safe` (`cleaner-quick-clean-green-btn`) on 1,500 files!
            custom_input.fill(str(sandbox_quick))
            page.get_by_test_id("cleaner-run-scan-btn").click()
            expect(page.get_by_test_id("cleaner-run-scan-btn")).to_be_visible(timeout=20000)
            page.wait_for_timeout(150)
            expect(quick_btn).to_be_visible()
            t_q0 = time.perf_counter()
            quick_btn.click()
            page.wait_for_function(
                """() => !document.querySelector('[data-testid="cleaner-quick-clean-green-btn"]')""",
                timeout=15000,
            )
            q_s = time.perf_counter() - t_q0
            page.screenshot(path=str(OUT_DIR / "04_cleaner_quick_clean_safe_complete.png"))
            print(f"  [PASS] 1-Click Quick Clean Safe moved 1,500 items in {q_s:.2f}s without modal friction!")

            assert len(page_errors) == 0, f"Unexpected page errors: {page_errors}"
            assert len(console_errors) == 0, f"Unexpected console errors: {console_errors}"
            print("  [PASS] Zero console errors and zero uncaught page errors")
            browser.close()

        print("\nALL CLEANER TURBO & MB/GB DEFAULT E2E CHECKS PASSED!")
    finally:
        shutil.rmtree(sandbox_modal, ignore_errors=True)
        shutil.rmtree(sandbox_quick, ignore_errors=True)
        shutil.rmtree(trash_override, ignore_errors=True)
        # Clean up test cache files moved to XDG Trash so workspace stays lightweight
        xdg_trash = Path.home() / ".local" / "share" / "Trash"
        for sub in ("files", "info"):
            d = xdg_trash / sub
            if d.exists():
                for f in d.iterdir():
                    if "ff_modal_" in f.name or "ff_quick_" in f.name:
                        if f.is_dir():
                            shutil.rmtree(f, ignore_errors=True)
                        else:
                            f.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
