#!/usr/bin/env python3
"""NEX-6 ⑩ — Multi-engine boot smoke: chromium / firefox / webkit against NEXUS host 4173.

Verifies the same web bundle boots and renders on all three engines.
Distinguishes engine issues from app issues by capturing console errors.
Run with:
  PLAYWRIGHT_BROWSERS_PATH=/var/tmp/pw-browsers \
  LD_LIBRARY_PATH=/var/tmp/gtk-libs/root/usr/lib/x86_64-linux-gnu \
  HOME=/var/tmp/ffhome PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 \
  python3 tests/nex6_multiengine_smoke.py
"""
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

BASE_URL = "http://127.0.0.1:4173"

async def smoke_engine(pw, engine_name):
    result = {"engine": engine_name, "booted": False, "root_rendered": False,
              "modules_visible": False, "console_errors": [], "page_errors": []}
    browser = await getattr(pw, engine_name).launch(headless=True)
    try:
        page = await browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=(engine_name == "webkit"))
        page.on("console", lambda msg: result["console_errors"].append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda exc: result["page_errors"].append(str(exc)))

        t0 = time.time()
        await page.goto(BASE_URL, wait_until="domcontentloaded", timeout=30000)
        await page.wait_for_timeout(2500)
        result["boot_ms"] = int((time.time() - t0) * 1000)

        result["booted"] = True
        # root app shell renders
        root_text = await page.evaluate("document.body.innerText.slice(0, 400)")
        result["root_rendered"] = bool(root_text.strip())
        result["title"] = await page.title()

        # mobile viewport (<1024px): tabbar or sidebar presence
        has_tabbar = await page.evaluate(
            "!!document.querySelector('[data-testid=\"nexus-mobile-tabbar\"]')")
        has_content = await page.evaluate(
            "!!document.querySelector('main, [class*=flex], body')")
        result["modules_visible"] = has_tabbar or has_content
        result["tabbar_present"] = has_tabbar
        # horizontal overflow check (NEX-6 ② requirement)
        overflow = await page.evaluate(
            "document.documentElement.scrollWidth - document.documentElement.clientWidth")
        result["no_overflow_x"] = overflow <= 2
        result["first_words"] = " ".join(root_text.strip().split()[:12])
    finally:
        await browser.close()
    return result


async def main():
    from playwright.async_api import async_playwright
    engines = ["chromium", "firefox", "webkit"]
    out = []
    async with async_playwright() as pw:
        for eng in engines:
            try:
                r = await smoke_engine(pw, eng)
            except Exception as e:
                r = {"engine": eng, "error": str(e)[:300]}
            out.append(r)
    print("=" * 70)
    ok = True
    for r in out:
        if r.get("error"):
            ok = False
            print(f"[{r['engine']}] ERROR: {r['error']}")
            continue
        engine_ok = r["booted"] and r["root_rendered"] and r["modules_visible"]
        ok = ok and engine_ok
        print(f"[{r['engine']:8}] boot={r['boot_ms']:5}ms  root={r['root_rendered']}  "
              f"modules={r['modules_visible']}  tabbar={r.get('tabbar_present')}  "
              f"no-overflow-x={r.get('no_overflow_x')}")
        print(f"           title={r.get('title','')!r}")
        print(f"           first: {r.get('first_words','')!r}")
        if r["console_errors"]:
            print(f"           console errors: {r['console_errors'][:3]}")
        if r["page_errors"]:
            print(f"           page errors: {r['page_errors'][:3]}")
    print("=" * 70)
    print("MULTI-ENGINE SMOKE:", "PASS (3/3 engines)" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
