"""r22 SLIDER AUDIT SUITE v2 — every SegmentedGlassBar (role=tablist) in the app,
every tab clicked + aria-selected asserted. Conditional bars get their setup."""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:4173'
SEL = '[role="tablist"][data-surface="liquid-glass-segmented"]'

async def audit_bar(pg, i, results, label):
    bar = pg.locator(SEL).nth(i)
    tabs = bar.locator('[role="tab"]')
    n = await tabs.count()
    info, ok = [], True
    for k in range(n):
        t = tabs.nth(k)
        tid = await t.get_attribute('data-testid')
        lbl = (await t.inner_text()).strip().replace('\n', ' ')[:26]
        await t.click(timeout=6000)
        await pg.wait_for_timeout(280)
        sel = await t.get_attribute('aria-selected')
        info.append((tid or lbl, sel))
        if sel != 'true':
            ok = False
    results.append((label, i, n, info, ok))

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append('CONSOLE: ' + m.text) if m.type == 'error' else None)
        R = []

        # MediaDownloader: mode switcher + platform strip (strip only mounts
        # on single/batch tabs — audit it after returning to 'single')
        await pg.goto(BASE + '/#/media', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="platform-chip-youtube"]', timeout=8000)
        for i in range(await pg.locator(SEL).count()):
            await audit_bar(pg, i, R, 'MediaDownloader-mode')
        if (await pg.locator('[data-testid="media-tab-single"]').get_attribute('aria-selected')) != 'true':
            await pg.locator('[data-testid="media-tab-single"]').click()
            await pg.wait_for_timeout(400)
        await pg.wait_for_selector('[data-testid="platform-chip-youtube"]', timeout=8000)
        for i in range(1, await pg.locator(SEL).count()):
            lbl = await pg.locator(SEL).nth(i).inner_text()
            if 'YouTube' in lbl:
                await audit_bar(pg, i, R, 'MediaDownloader-platforms')

        # FileConverter: quality slider
        await pg.goto(BASE + '/#/converter', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="converter-quality-lossless"]', timeout=8000)
        for i in range(await pg.locator(SEL).count()):
            await audit_bar(pg, i, R, 'FileConverter')

        # UniversalCompressor: mode slider
        await pg.goto(BASE + '/#/compressor', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="compress-mode-files"]', timeout=8000)
        for i in range(await pg.locator(SEL).count()):
            await audit_bar(pg, i, R, 'UniversalCompressor')

        # PdfStudio: 5-tool bar + watermark-type bar (setup: watermark tab)
        await pg.goto(BASE + '/#/images-pdf', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="pdf-tab-watermark-clean"]', timeout=8000)
        await audit_bar(pg, 0, R, 'PdfStudio-main')
        await pg.locator('[data-testid="pdf-tab-watermark-clean"]').click()
        await pg.wait_for_timeout(450)
        for i in range(1, await pg.locator(SEL).count()):
            await audit_bar(pg, i, R, 'PdfStudio-watermark-type')

        # QrStudio: main tabs + wifi security + export size (auto-generates on mount)
        await pg.goto(BASE + '/#/qr', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="qr-preview-img"]', timeout=10000)
        await pg.wait_for_timeout(300)
        await audit_bar(pg, 0, R, 'QrStudio-main')
        # back to create tab before conditional setups
        if (await pg.locator('[data-testid="qr-tab-create"]').get_attribute('aria-selected')) != 'true':
            await pg.locator('[data-testid="qr-tab-create"]').click()
            await pg.wait_for_timeout(400)
        # export-size bar (create tab, QR auto-generated on mount)
        n_now = await pg.locator(SEL).count()
        for i in range(1, n_now):
            lbl = await pg.locator(SEL).nth(i).inner_text()
            if '512px' in lbl:
                await audit_bar(pg, i, R, 'QrStudio-export-size')
        # wifi security bar
        await pg.locator('[data-testid="qr-type-wifi"]').click()
        await pg.wait_for_timeout(500)
        n_now = await pg.locator(SEL).count()
        for i in range(1, n_now):
            lbl = await pg.locator(SEL).nth(i).inner_text()
            if 'WPA' in lbl:
                await audit_bar(pg, i, R, 'QrStudio-wifi-security')

        # PcAnalyzer: advanced 9-tab bar (setup: toggle)
        await pg.goto(BASE + '/#/analyzer', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="analyzer-advanced-toggle"]', timeout=8000)
        await pg.locator('[data-testid="analyzer-advanced-toggle"]').click()
        await pg.wait_for_timeout(400)
        for i in range(await pg.locator(SEL).count()):
            await audit_bar(pg, i, R, 'PcAnalyzer-advanced')

        # SystemCleaner / TempMail / TempNumber
        for route, label, seed in [
            ('/#/cleaner', 'SystemCleaner', 'cleaner-tab-cleanup'),
            ('/#/tempmail', 'TempMail', 'tempmail-tab-inbox'),
            ('/#/tempnumber', 'TempNumber', 'tempnumber-tab-numbers'),
        ]:
            await pg.goto(BASE + route, wait_until='networkidle')
            await pg.wait_for_selector(f'[data-testid="{seed}"]', timeout=8000)
            for i in range(await pg.locator(SEL).count()):
                await audit_bar(pg, i, R, label)

        bars = len(R)
        tabs_total = sum(r[2] for r in R)
        all_ok = all(r[4] for r in R)
        print(f"=== SLIDER AUDIT v2: {bars} bars, {tabs_total} tabs clicked ===")
        for label, i, n, info, ok in R:
            fails = [f"{k}={v}" for k, v in info if v != 'true']
            print(f"{'PASS' if ok else 'FAIL'} {label} bar#{i} tabs={n} " +
                  ("all OK" if ok else "FAILED: " + ", ".join(fails)))
        print(f"PAGE ERRORS: {len(errs)}")
        for e in errs[:5]:
            print('  ', e)
        json.dump({'bars': bars, 'tabs': tabs_total, 'ok': all_ok and not errs, 'errors': errs},
                  open('/home/user/NEXUS/tests/latest_slider_audit.json', 'w'), indent=1)
        await b.close()
        sys.exit(0 if all_ok and not errs else 1)

asyncio.run(main())
