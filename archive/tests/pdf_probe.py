import asyncio, sys
from playwright.async_api import async_playwright

TABS = ['compress','images-to-pdf','merge-split','pdf-to-images','watermark-clean']

async def probe(base, W):
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': W, 'height': 900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(base + '/#/images-pdf', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="pdf-tab-watermark-clean"]', timeout=8000)
        bar = pg.locator('[data-surface="liquid-glass-segmented"]').first
        bo = await bar.bounding_box()
        rows = {}
        for t in TABS:
            bb = await pg.locator(f'[data-testid="pdf-tab-{t}"]').bounding_box()
            rows[t] = (round(bb['x']), round(bb['y']), round(bb['width']))
        nrows = len(set(r[1] for r in rows.values()))
        print(f"W={W} bar y={round(bo['y'])} h={round(bo['height'])} rows={nrows} geom={rows}")
        for t in TABS:
            await pg.locator(f'[data-testid="pdf-tab-{t}"]').click(timeout=4000)
            await pg.wait_for_timeout(320)
            sel = await pg.locator(f'[data-testid="pdf-tab-{t}"]').get_attribute('aria-selected')
            print(f"  click {t}: aria-selected={sel}")
        await pg.locator('[data-testid="pdf-tab-compress"]').click()
        await pg.wait_for_timeout(300)
        wm = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').bounding_box()
        await pg.mouse.move(wm['x'] + wm['width']/2, wm['y'] + wm['height']/2)
        await pg.mouse.down()
        await pg.mouse.move(wm['x'] + wm['width']/2 + 2, wm['y'] + wm['height']/2, steps=3)
        await pg.mouse.up()
        await pg.wait_for_timeout(400)
        sel = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').get_attribute('aria-selected')
        print(f"  drag->watermark-clean: aria-selected={sel}")
        if errs: print('  PAGEERRORS:', errs[:3])
        await b.close()

async def main():
    base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173'
    for W in (1440, 1100, 950):
        await probe(base, W)

asyncio.run(main())
