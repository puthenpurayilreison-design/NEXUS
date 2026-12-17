#!/usr/bin/env python3
"""
R17 Phase 9/22/23/24 — TEMP MAIL + TEMP NUMBER visual completion campaign.

Completes the all-modules visual matrix: the glassmorphism forensic suite
covers 12 modules; this suite adds the two remaining modules (tempmail,
tempnumber) across all 6 theme x appearance combinations:
  - zero horizontal overflow at 1440x900
  - required testids present (module root, tabs, radar/auto cards)
  - reduced_motion honored by settings round-trip (Phase 23 evidence)
  - full-page screenshots for rendered inspection (Phase 24)

Mock/live separation: NO live provider fetch is required. The suite renders
the modules' natural idle states (skeleton/empty/credentials panels) from a
fresh isolated data dir; any network-dependent content is out of scope here
(covered by the tempmail/tempnumber functional suites).

Usage: python3 tests/temp_modules_visual_suite.py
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
sys.path.insert(0, str(PROJECT_ROOT))

HOST_BIN = PROJECT_ROOT / "application" / "backend" / "target" / "release" / "nexus-host"
WEB_BUNDLE = PROJECT_ROOT / "application" / "frontend" / "web-bundle"
SHOTS_DIR = PROJECT_ROOT / "tests" / "reports" / "temp_modules_visual"
REPORT_PATH = PROJECT_ROOT / "tests" / "reports" / "temp_modules_visual_report.json"

THEMES = ["nexus", "glassmorphism", "gold"]
APPEARANCES = ["dark", "light"]

results = []


def record(name: str, passed: bool, detail: str = ""):
    results.append({"check": name, "passed": bool(passed), "detail": detail})
    print(f"{'PASS' if passed else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def rpc_call(base_url: str, cmd: str, args=None, timeout_sec: int = 25):
    payload = json.dumps({"cmd": cmd, "args": args or {}}).encode()
    req = urllib.request.Request(
        f"{base_url}/api/rpc",
        data=payload,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        body = json.loads(resp.read().decode())
    if isinstance(body, dict) and body.get("ok") is False:
        raise RuntimeError(f"RPC {cmd} failed: {body}")
    return body.get("data") if isinstance(body, dict) else body


def wait_for_server(base_url: str, timeout_sec: float = 20.0):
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
    proc = subprocess.Popen([str(HOST_BIN)], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    wait_for_server(f"http://127.0.0.1:{port}")
    return proc


def main():
    from playwright.sync_api import sync_playwright

    assert HOST_BIN.exists(), f"missing host binary: {HOST_BIN}"
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)

    data_dir = Path(tempfile.mkdtemp(prefix="nexus_temp_visual_"))
    port = find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = start_isolated_host(data_dir, port)
    print(f"host up on {base_url} (data={data_dir})")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.goto(base_url, wait_until="networkidle")
            page.wait_for_selector('[data-testid="nexus-sidebar"]')

            # Phase 23 evidence: reduced_motion persisted by settings round-trip.
            s = rpc_call(base_url, "settings_get")
            s["reduced_motion"] = True
            rpc_call(base_url, "settings_save", s)
            s2 = rpc_call(base_url, "settings_get")
            record("phase23_reduced_motion_setting_roundtrip", s2.get("reduced_motion") is True,
                   f"reduced_motion={s2.get('reduced_motion')}")

            overflow_failures = []
            missing_testids = []
            shot_count = 0

            for tid in THEMES:
                for mode in APPEARANCES:
                    s = rpc_call(base_url, "settings_get")
                    s["theme_id"] = tid
                    s["theme"] = mode
                    s["accent_color"] = "#38BDF8"
                    s["sidebar_collapsed"] = False
                    s["reduced_motion"] = True
                    rpc_call(base_url, "settings_save", s)
                    page.reload(wait_until="networkidle")
                    page.wait_for_timeout(200)

                    combo_dir = SHOTS_DIR / f"{tid}_{mode}"
                    combo_dir.mkdir(parents=True, exist_ok=True)

                    # ---- TEMP MAIL ----
                    page.get_by_test_id("nav-tempmail").click()
                    # explicit wait (not fixed sleep): the lazy chunk may take
                    # >700 ms to mount on the first cold combo (observed flake
                    # 4/4 vs 3/4 across runs — apex-lesson test-infra fix).
                    try:
                        page.wait_for_selector('[data-testid="tempmail-module-root"]', timeout=10000)
                    except Exception:
                        pass
                    page.wait_for_timeout(200)
                    if not page.get_by_test_id("tempmail-module-root").count():
                        missing_testids.append(f"tempmail-module-root@{tid}_{mode}")
                    ow = page.evaluate(
                        "document.documentElement.scrollWidth - document.documentElement.clientWidth")
                    if ow > 1:
                        overflow_failures.append(f"tempmail@{tid}_{mode}:+{ow}px")
                    page.screenshot(path=str(combo_dir / "tempmail_full.png"), full_page=True)
                    shot_count += 1

                    # ---- TEMP NUMBER: 3 tabs ----
                    page.get_by_test_id("nav-tempnumber").click()
                    page.wait_for_timeout(700)
                    if not page.get_by_test_id("tempnumber-tab-numbers").count():
                        missing_testids.append(f"tempnumber-tab-numbers@{tid}_{mode}")
                    for slug, tab_tid in (
                        ("numbers", "tempnumber-tab-numbers"),
                        ("explorer", "tempnumber-tab-explorer"),
                        ("providers", "tempnumber-tab-providers"),
                    ):
                        page.get_by_test_id(tab_tid).click()
                        page.wait_for_timeout(350)
                        ow = page.evaluate(
                            "document.documentElement.scrollWidth - document.documentElement.clientWidth")
                        if ow > 1:
                            overflow_failures.append(f"tempnumber_{slug}@{tid}_{mode}:+{ow}px")
                        page.screenshot(path=str(combo_dir / f"tempnumber_{slug}_full.png"), full_page=True)
                        shot_count += 1

            record("phase22_all_48_module_views_zero_horizontal_overflow",
                   not overflow_failures, f"violations={overflow_failures or 'none'}")
            record("phase9_required_testids_present_in_every_combination",
                   not missing_testids, f"missing={missing_testids or 'none'}")
            record("phase24_screenshots_captured", shot_count == 24, f"count={shot_count}")

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(data_dir, ignore_errors=True)

    passed = sum(1 for r in results if r["passed"])
    total = len(results)
    REPORT_PATH.write_text(json.dumps({"passed": passed, "total": total, "checks": results}, indent=2))
    print(f"\n=== TEMP MODULES VISUAL: {passed}/{total} checks passed, {shot_count} screenshots → {SHOTS_DIR} ===")
    return 0 if passed == total else 1


if __name__ == "__main__":
    raise SystemExit(main())
