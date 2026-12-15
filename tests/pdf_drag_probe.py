import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        for W in (1440, 1100):
            pg = await b.new_page(viewport={'width': W, 'height': 900})
            await pg.goto('http://127.0.0.1:4173/#/images-pdf', wait_until='networkidle')
            await pg.wait_for_selector('[data-testid="pdf-tab-watermark-clean"]', timeout=8000)
            # REAL drag: press on compress, travel >4px, release over watermark-clean
            cp = await pg.locator('[data-testid="pdf-tab-compress"]').bounding_box()
            wm = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').bounding_box()
            await pg.mouse.move(cp['x'] + cp['width']/2, cp['y'] + cp['height']/2)
            await pg.mouse.down()
            steps = 14
            for i in range(1, steps + 1):
                t = i / steps
                await pg.mouse.move(cp['x'] + cp['width']/2 + (wm['x'] + wm['width']/2 - cp['x'] - cp['width']/2) * t,
                                    cp['y'] + cp['height']/2 + (wm['y'] + wm['height']/2 - cp['y'] - cp['height']/2) * t)
            await pg.mouse.up()
            await pg.wait_for_timeout(450)
            sel = await pg.locator('[data-testid="pdf-tab-watermark-clean"]').get_attribute('aria-selected')
            comp = await pg.locator('[data-testid="pdf-tab-compress"]').get_attribute('aria-selected')
            print(f"W={W} REAL drag compress->watermark: watermark={sel} compress={comp}")
            await pg.close()
        await b.close()

asyncio.run(main())
