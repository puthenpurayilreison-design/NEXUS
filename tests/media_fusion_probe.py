import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append('CONSOLE-ERR: ' + m.text) if m.type == 'error' else None)
        await pg.goto('http://127.0.0.1:4173/#/media', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="platform-chip-youtube"]', timeout=8000)
        strip = pg.locator('[data-surface="liquid-glass-segmented"][aria-label="Supported stream platforms"]')
        print("strip count:", await strip.count())
        chips = ['youtube','tiktok','instagram','facebook','x']
        for c in chips:
            bb = await pg.locator(f'[data-testid="platform-chip-{c}"]').count()
            print(f"  chip {c}: present={bb}")
        print("  more button:", await pg.locator('[data-testid="platform-chip-more"]').count())
        # click TikTok -> selected + overlay tint
        await pg.locator('[data-testid="platform-chip-tiktok"]').click()
        await pg.wait_for_timeout(400)
        sel = await pg.locator('[data-testid="platform-chip-tiktok"]').get_attribute('aria-selected')
        ov1 = await pg.evaluate("""() => {
          const pill = document.querySelector('[aria-label="Supported stream platforms"] .liquid-active-pill');
          return getComputedStyle(pill.firstElementChild).backgroundColor;
        }""")
        print(f"  after click TikTok: aria-selected={sel} overlay={ov1}")
        # click Facebook -> overlay changes
        await pg.locator('[data-testid="platform-chip-facebook"]').click()
        await pg.wait_for_timeout(400)
        ov2 = await pg.evaluate("""() => {
          const pill = document.querySelector('[aria-label="Supported stream platforms"] .liquid-active-pill');
          return getComputedStyle(pill.firstElementChild).backgroundColor;
        }""")
        print(f"  after click Facebook: overlay={ov2} changed={ov1 != ov2}")
        # DRAG YouTube -> Facebook with mid-drag fusion samples
        yt = await pg.locator('[data-testid="platform-chip-youtube"]').bounding_box()
        fb = await pg.locator('[data-testid="platform-chip-facebook"]').bounding_box()
        await pg.locator('[data-testid="platform-chip-youtube"]').click()
        await pg.wait_for_timeout(400)
        samples = []
        await pg.mouse.move(yt['x'] + yt['width']/2, yt['y'] + yt['height']/2)
        await pg.mouse.down()
        for i in range(1, 11):
            t = i / 10
            x = yt['x'] + yt['width']/2 + (fb['x'] + fb['width']/2 - yt['x'] - yt['width']/2) * t
            await pg.mouse.move(x, yt['y'] + yt['height']/2)
            col = await pg.evaluate("""() => {
              const pill = document.querySelector('[aria-label="Supported stream platforms"] .liquid-active-pill');
              return { ov: getComputedStyle(pill.firstElementChild).backgroundColor,
                       sheen: pill.style.getPropertyValue('--seg-sheen-x'),
                       live: pill.classList.contains('seg-fusion-live') };
            }""")
            samples.append((round(t,1), col['ov'], col['sheen'], col['live']))
        await pg.mouse.up()
        await pg.wait_for_timeout(400)
        for t, ov, sh, live in samples[1::3]:
            print(f"  drag t={t}: overlay={ov} sheen={sh} live={live}")
        final = await pg.evaluate("""() => {
          const pill = document.querySelector('[aria-label="Supported stream platforms"] .liquid-active-pill');
          return { ov: getComputedStyle(pill.firstElementChild).backgroundColor, live: pill.classList.contains('seg-fusion-live') };
        }""")
        print(f"  settled: overlay={final['ov']} fusion-live={final['live']}")
        fb_sel = await pg.locator('[data-testid="platform-chip-facebook"]').get_attribute('aria-selected')
        print(f"  drag landed Facebook: aria-selected={fb_sel}")
        # More popover
        await pg.locator('[data-testid="platform-chip-more"]').click()
        await pg.wait_for_timeout(300)
        pop = await pg.locator('[data-testid^="more-platform-"]').count()
        print(f"  +More popover items: {pop}")
        # URL detection drives pill: paste a YouTube URL
        await pg.locator('[data-testid="platform-chip-youtube"]').click()
        await pg.wait_for_timeout(200)
        await pg.fill('[data-testid="media-url-input"]', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
        await pg.wait_for_timeout(500)
        sel_yt = await pg.locator('[data-testid="platform-chip-youtube"]').get_attribute('aria-selected')
        print(f"  paste YT URL -> youtube chip selected={sel_yt}")
        uniq = set(s[1] for s in samples)
        print(f"  fusion mid-drag distinct colors: {len(uniq)}")
        if errs: print('ERRORS:', errs[:5])
        await b.close()

asyncio.run(main())
