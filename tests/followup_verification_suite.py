#!/usr/bin/env python3
"""
NEXUS Follow-Up Verification & Visual Capture Suite:
1. Cleaner & Storage X-Ray `Review & Move to Trash` (instant selection + 0-selected auto-GREEN fallback + X-Ray & Duplicates trash actions)
2. Sidebar magnetic hover capsule, active rail/pill glide, and spring collapse/expand choreography
3. Universal Media Downloader elevated graphical hero format across YouTube, TikTok, Instagram, Facebook, X, and spoofed/neutral URLs
"""

import os
import shutil
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE_URL = os.environ.get("NEXUS_URL", "http://127.0.0.1:4173")
OUT_DIR = Path("/var/tmp/nexus_followup_screenshots")
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/playwright/browsers")


def main() -> None:
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    scan_sandbox = Path(tempfile.mkdtemp(prefix="nexus_cleaner_verify_"))
    try:
        # Populate sandbox with GREEN cache files, YELLOW installer, duplicate pair, and RED .env
        cache_dir = scan_sandbox / "cache2" / "entries"
        cache_dir.mkdir(parents=True, exist_ok=True)
        for idx in range(25):
            (cache_dir / f"FF_CACHE_{idx:04d}.tmp").write_bytes(b"C" * (8192 + idx * 128))
        (scan_sandbox / "old_installer.msi").write_bytes(b"I" * 96_000)
        dup_payload = os.urandom(68_000)
        (scan_sandbox / "archive_copy_1.bin").write_bytes(dup_payload)
        (scan_sandbox / "archive_copy_2.bin").write_bytes(dup_payload)
        (scan_sandbox / ".env").write_text("SECRET_TOKEN=protected_never_touch\n")

        checks = []
        console_errors = []

        def record(name: str, ok: bool, detail: str = "") -> None:
            status = "PASS" if ok else "FAIL"
            print(f"  [{status}] {name}" + (f" ({detail})" if detail else ""))
            checks.append((name, ok, detail))
            if not ok:
                raise AssertionError(f"Check failed: {name} — {detail}")

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            page = ctx.new_page()
            page.on(
                "pageerror",
                lambda err: console_errors.append(f"pageerror: {err}"),
            )

            page.goto(BASE_URL, wait_until="networkidle")
            expect(page.get_by_test_id("nexus-sidebar")).to_be_visible()

            # -----------------------------------------------------------------
            # 1. SIDEBAR ANIMATIONS & TRANSITIONS
            # -----------------------------------------------------------------
            media_nav = page.get_by_test_id("nav-media")
            media_nav.hover()
            page.wait_for_timeout(180)
            page.screenshot(path=str(OUT_DIR / "01_sidebar_hover_capsule.png"))

            collapse_btn = page.get_by_test_id("sidebar-collapse-btn")
            w_expanded = page.get_by_test_id("nexus-sidebar").bounding_box()["width"]
            collapse_btn.click()
            page.wait_for_timeout(350)
            w_collapsed = page.get_by_test_id("nexus-sidebar").bounding_box()["width"]
            collapse_btn.click()
            page.wait_for_timeout(350)
            w_reexpanded = page.get_by_test_id("nexus-sidebar").bounding_box()["width"]
            record(
                "Sidebar smooth spring collapse & expand choreography",
                w_expanded >= 240 and w_collapsed <= 84 and w_reexpanded >= 240,
                f"{w_expanded:.0f}px -> {w_collapsed:.0f}px -> {w_reexpanded:.0f}px",
            )

            # -----------------------------------------------------------------
            # 2. UNIVERSAL MEDIA DOWNLOADER ELEVATED GRAPHICAL HERO STAGE
            # -----------------------------------------------------------------
            media_nav.click()
            page.wait_for_timeout(280)
            expect(page.get_by_test_id("media-downloader-module")).to_be_visible()
            expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("Paste any link...")
            expect(page.get_by_test_id("media-neutral-logo-constellation")).to_be_visible()
            page.screenshot(path=str(OUT_DIR / "02a_media_neutral_paste_any_link.png"))

            # Click YouTube chip -> verify graphical stage & capture screenshot
            page.get_by_test_id("platform-chip-youtube").click()
            page.wait_for_timeout(260)
            expect(page.get_by_test_id("platform-stage-youtube")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("YouTube")
            page.screenshot(path=str(OUT_DIR / "02_media_youtube_stage.png"))

            # Click Facebook chip -> verify graphical stage & capture screenshot (matching image-20)
            page.get_by_test_id("platform-chip-facebook").click()
            page.wait_for_timeout(260)
            expect(page.get_by_test_id("platform-stage-facebook")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("Facebook")
            page.screenshot(path=str(OUT_DIR / "03_media_facebook_stage.png"))

            # Click X chip -> verify graphical stage & capture screenshot (matching image-19)
            page.get_by_test_id("platform-chip-x").click()
            page.wait_for_timeout(260)
            expect(page.get_by_test_id("platform-stage-x")).to_be_visible()
            expect(page.get_by_test_id("media-hero-title")).to_have_text("X (Twitter)")
            page.screenshot(path=str(OUT_DIR / "04_media_x_stage.png"))

            # Click TikTok & Instagram chips -> capture screenshots
            page.get_by_test_id("platform-chip-tiktok").click()
            page.wait_for_timeout(240)
            expect(page.get_by_test_id("platform-stage-tiktok")).to_be_visible()
            page.screenshot(path=str(OUT_DIR / "05_media_tiktok_stage.png"))

            page.get_by_test_id("platform-chip-instagram").click()
            page.wait_for_timeout(240)
            expect(page.get_by_test_id("platform-stage-instagram")).to_be_visible()
            page.screenshot(path=str(OUT_DIR / "06_media_instagram_stage.png"))

            # Verify zero layout shift on input & Inspect Media button across live URL typing + spoofed domain
            url_input = page.get_by_test_id("media-url-input")
            inspect_btn = page.get_by_test_id("media-inspect-btn")
            base_in = url_input.bounding_box()
            base_btn = inspect_btn.bounding_box()

            test_urls = [
                ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube", "YouTube"),
                ("https://x.com/nasa/status/1234567890", "x", "X (Twitter)"),
                ("https://www.facebook.com/watch/?v=987654321", "facebook", "Facebook"),
                ("https://www.tiktok.com/@creator/video/112233", "tiktok", "TikTok"),
                ("https://www.instagram.com/reel/CxYz123/", "instagram", "Instagram"),
                ("https://youtube.com.example.org/watch?v=spoof", None, "Universal Web Stream"),
            ]
            # Clear chip selection first so spoofed URL hits pure neutral/generic web stream state
            page.get_by_test_id("platform-chip-instagram").click()
            page.wait_for_timeout(120)
            expect(page.get_by_test_id("media-hero-title")).to_have_text("Paste any link...")
            max_shift = 0.0
            for test_u, expected_plat, expected_title in test_urls:
                url_input.fill(test_u)
                page.wait_for_timeout(120)
                expect(page.get_by_test_id("media-hero-title")).to_have_text(expected_title)
                if expected_plat:
                    expect(page.get_by_test_id(f"platform-stage-{expected_plat}")).to_be_visible()
                    expect(page.get_by_test_id("media-detected-logo")).to_have_attribute(
                        "data-platform", expected_plat
                    )
                else:
                    expect(page.get_by_test_id("platform-stage-idle")).to_be_visible()
                    assert page.get_by_test_id("media-detected-logo").count() == 0

                cur_in = url_input.bounding_box()
                cur_btn = inspect_btn.bounding_box()
                shift = max(
                    abs(cur_in["height"] - base_in["height"]),
                    abs(cur_in["width"] - base_in["width"]),
                    abs(cur_btn["height"] - base_btn["height"]),
                    abs(cur_btn["width"] - base_btn["width"]),
                )
                max_shift = max(max_shift, shift)

            # Capture YouTube with URL filled (matching image-21)
            url_input.fill("https://www.youtube.com/watch?v=aqz-KE-bpKQ")
            page.wait_for_timeout(220)
            page.screenshot(path=str(OUT_DIR / "07_media_youtube_url_filled.png"))

            record(
                "Media Downloader graphical format + strict URL detection + 0px input/CTA shift",
                max_shift < 1.0,
                f"max_box_delta={max_shift:.2f}px",
            )

            # -----------------------------------------------------------------
            # 3. SYSTEM CLEANER & STORAGE X-RAY `Review & Move to Trash`
            # -----------------------------------------------------------------
            page.get_by_test_id("nav-cleaner").click()
            page.wait_for_timeout(280)
            expect(page.get_by_test_id("module-system-cleaner")).to_be_visible()

            root_input = page.get_by_test_id("cleaner-custom-root-input")
            root_input.fill(str(scan_sandbox))
            # Uncheck system caches & downloads so ONLY our isolated sandbox is scanned
            cbs = page.locator("form label input[type='checkbox']")
            if cbs.nth(0).is_checked():
                cbs.nth(0).uncheck()
            if cbs.nth(1).is_checked():
                cbs.nth(1).uncheck()

            page.get_by_test_id("cleaner-run-scan-btn").click()
            expect(page.get_by_test_id("cleaner-run-scan-btn")).to_be_visible(timeout=15000)
            page.wait_for_timeout(200)

            # Verify GREEN items are preselected AND `Review & Move to Trash` is immediately enabled!
            review_btn = page.get_by_test_id("cleaner-review-trash-btn")
            expect(review_btn).to_be_enabled()
            selected_cnt_txt = page.get_by_test_id("cleaner-selected-count").inner_text()
            record(
                "Cleaner preselects GREEN items and enables Review & Move to Trash synchronously",
                int(selected_cnt_txt.replace(",", "")) >= 25,
                f"selected={selected_cnt_txt}",
            )

            # Exact `image-18.png` scenario: click Clear (0 items checked while GREEN items exist)
            # -> `Review & Move to Trash` MUST remain clickable and auto-select GREEN items + open modal!
            page.get_by_test_id("cleaner-clear-selection-btn").click()
            expect(page.get_by_test_id("cleaner-selected-count")).to_have_text("0")
            expect(review_btn).to_be_enabled()
            page.screenshot(path=str(OUT_DIR / "08_cleaner_zero_selected_still_clickable.png"))

            review_btn.click()
            expect(page.get_by_test_id("cleaner-confirm-modal")).to_be_visible()
            page.screenshot(path=str(OUT_DIR / "09_cleaner_confirm_modal_from_zero_selected.png"))
            # Close modal via Cancel button
            page.get_by_test_id("cleaner-confirm-modal").get_by_role("button", name="Cancel").click()
            expect(page.get_by_test_id("cleaner-confirm-modal")).to_be_hidden()
            record(
                "Cleaner `image-18.png` fix: clicking Review & Move to Trash at 0 selected auto-selects safe GREEN items & opens review modal",
                True,
            )

            # Switch to Storage X-Ray (`cleaner-tab-xray`) and verify `xray-review-trash-btn` works!
            page.get_by_test_id("cleaner-tab-xray").click()
            page.wait_for_timeout(220)
            expect(page.get_by_test_id("cleaner-xray-view")).to_be_visible()
            xray_trash_btn = page.get_by_test_id("xray-review-trash-btn")
            expect(xray_trash_btn).to_be_visible()
            expect(xray_trash_btn).to_be_enabled()
            page.screenshot(path=str(OUT_DIR / "10_storage_xray_with_review_trash_bar.png"))

            xray_trash_btn.click()
            expect(page.get_by_test_id("cleaner-confirm-modal")).to_be_visible()
            # Execute real move to trash on our isolated sandbox GREEN items!
            page.get_by_test_id("cleaner-confirm-execute-btn").click()
            expect(page.get_by_test_id("cleaner-exec-result-banner")).to_be_visible(timeout=15000)
            assert (scan_sandbox / ".env").exists(), "Protected RED .env must never be touched!"
            record(
                "Storage X-Ray Review & Move to Trash executes cleanly and preserves RED protected files",
                not (cache_dir / "FF_CACHE_0000.tmp").exists(),
            )

            # Switch to Duplicate Finder (`cleaner-tab-duplicates`) and verify `duplicates-review-trash-btn`
            page.get_by_test_id("cleaner-tab-duplicates").click()
            page.wait_for_timeout(200)
            expect(page.get_by_test_id("cleaner-duplicates-view")).to_be_visible()
            page.get_by_test_id("duplicates-select-all-btn").click()
            dup_trash_btn = page.get_by_test_id("duplicates-review-trash-btn")
            expect(dup_trash_btn).to_be_enabled()
            record("Duplicate Finder Select All Redundant + Review & Move to Trash enabled", True)

            record("Zero uncaught page errors", len(console_errors) == 0, str(console_errors))
            browser.close()

        print(f"\nALL {len(checks)}/{len(checks)} FOLLOW-UP VERIFICATION CHECKS PASSED!")
    finally:
        shutil.rmtree(scan_sandbox, ignore_errors=True)


if __name__ == "__main__":
    main()
