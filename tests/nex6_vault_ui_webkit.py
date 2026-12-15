#!/usr/bin/env python3
"""NEX-6 (corrected) — Vault password-only unlock + 3 saved access types, per engine.

Corrected design: the vault ALWAYS unlocks with the master password ONLY. Inside
the unlocked vault, three kinds of access credentials can be SAVED:
  (Email+Pass) (Code+Pass) (KEY) — as encrypted records with a visible type badge.

Covers per engine (webkit / firefox / chromium):
  1. Setup card: password + confirm only (no method selector / PIN / code screens).
  2. Unlock card: master password only.
  3. Save an Email + Password access inside the vault → badge visible.
  4. Save a Code + Password access inside the vault → badge visible.
  5. Save an Access Key inside the vault → badge visible.
  6. Lock + re-unlock with the master password → typed records still listed.

Run with the engine env (see nex6_multiengine_smoke.py docstring):
  NEX6_BASE_URL=http://127.0.0.1:<port> python3 tests/nex6_vault_ui_webkit.py webkit firefox chromium
  (use a FRESH host per engine — the flow initializes the vault)
"""
import asyncio
import os
import sys

BASE_URL = os.environ.get("NEX6_BASE_URL", "http://127.0.0.1:4173")
PASSWORD = "CorrectHorse!Battery2026"

js_click = lambda tid: (
    f"document.querySelector('[data-testid=\"{tid}\"]')?.click()"
)


async def run_vault_flow(pw, engine):
    browser = await getattr(pw, engine).launch(headless=True)
    report = {"engine": engine, "steps": {}, "errors": []}
    try:
        ctx = await browser.new_context(viewport={"width": 1280, "height": 900})
        page = await ctx.new_page()
        page.on("pageerror", lambda e: report["errors"].append(str(e)[:200]))

        await page.goto(BASE_URL, wait_until="domcontentloaded", timeout=30000)
        await page.wait_for_timeout(2200)
        await page.evaluate("location.hash = '#/vault'")
        await page.wait_for_timeout(1600)

        # 1) setup card: NO method selector screens, password + confirm only
        for absent in ("vault-method-email", "vault-method-pin", "vault-method-key",
                       "vault-setup-email", "vault-setup-pin", "vault-setup-key"):
            n = await page.locator(f'[data-testid="{absent}"]').count()
            report["steps"][f"absent:{absent}"] = n == 0
        await page.fill('[data-testid="vault-setup-pass"]', PASSWORD)
        await page.fill('[data-testid="vault-setup-confirm"]', PASSWORD)
        await page.evaluate(js_click("vault-init-submit-btn"))
        await page.wait_for_timeout(2000)

        # recovery key gate
        ack = page.locator('[data-testid="vault-confirm-recovery-btn"]')
        if await ack.count():
            report["steps"]["recovery_gate"] = True
            await page.evaluate(js_click("vault-ack-recovery-checkbox"))
            await page.wait_for_timeout(300)
            await page.evaluate(js_click("vault-confirm-recovery-btn"))
            await page.wait_for_timeout(1200)

        report["steps"]["pw_only_unlocked"] = await page.locator(
            '[data-testid="vault-unlocked-workspace"]').count() > 0

        # helper: save a typed record inside the vault
        async def save_typed(tid, title, fields, pw_field="vault-item-password"):
            await page.evaluate(js_click("vault-new-item-btn"))
            await page.wait_for_timeout(500)
            await page.evaluate(js_click(f"vault-cred-type-{tid}"))
            await page.wait_for_timeout(300)
            await page.fill('[data-testid="vault-item-title"]', title)
            for ftid, value in fields:
                await page.fill(f'[data-testid="{ftid}"]', value)
            if tid != "key":
                await page.fill(f'[data-testid="{pw_field}"]', "Typed#Secret9")
            await page.evaluate(js_click("vault-save-item-btn"))
            await page.wait_for_timeout(1200)

        # 2) Email + Password access saved inside the vault
        await save_typed("email", "Gmail Personal",
                         [("vault-item-email", "user@example.com")])
        # 3) Code + Password access
        await save_typed("code", "Bank Portal", [("vault-item-code", "4821")])
        # 4) Access Key
        await save_typed("key", "CI Token", [("vault-item-key", "ghp_16charkey_min")])

        badges = await page.locator('[data-testid="vault-item-type-badge"]').count()
        report["steps"]["three_type_badges"] = badges == 3
        body = await page.evaluate("document.body.innerText")
        report["steps"]["labels_visible"] = (
            "Email + Password" in body and "Code + Password" in body and "Access Key" in body)

        # 5) lock + password-only re-unlock
        await page.evaluate(js_click("vault-lock-btn"))
        await page.wait_for_timeout(1200)
        n_pin = await page.locator('[data-testid="vault-unlock-pin"]').count()
        n_key = await page.locator('[data-testid="vault-unlock-key"]').count()
        n_email = await page.locator('[data-testid="vault-unlock-email"]').count()
        report["steps"]["unlock_pw_only"] = (n_pin == 0 and n_key == 0 and n_email == 0)
        await page.fill('[data-testid="vault-unlock-pass"]', PASSWORD)
        await page.evaluate(js_click("vault-unlock-btn"))
        await page.wait_for_timeout(2000)
        report["steps"]["re_unlocked"] = await page.locator(
            '[data-testid="vault-unlocked-workspace"]').count() > 0
        report["steps"]["records_survive"] = (await page.locator(
            '[data-testid="vault-item-type-badge"]').count()) == 3

    except Exception as e:
        report["errors"].append(str(e)[:300])
    finally:
        await browser.close()
    return report


async def main():
    from playwright.async_api import async_playwright
    engines = sys.argv[1:] or ["webkit", "firefox", "chromium"]
    all_ok = True
    async with async_playwright() as pw:
        for eng in engines:
            r = await run_vault_flow(pw, eng)
            print("=" * 66)
            print(f"[{eng}] errors: {r['errors'][:2] if r['errors'] else 'none'}")
            ok = not r["errors"]
            for k, v in r["steps"].items():
                print(f"  {k:38} {v}")
                ok = ok and bool(v)
            print(f"[{eng}] CORRECTED VAULT FLOW:", "PASS" if ok else "FAIL")
            all_ok = all_ok and ok
    print("=" * 66)
    print("NEX-6 CORRECTED VAULT:", "PASS" if all_ok else "FAIL")
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
