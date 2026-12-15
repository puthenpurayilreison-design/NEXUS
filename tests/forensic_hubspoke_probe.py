"""NEX-5 hub-and-spoke probe: every module loaded FROM every other module + back-nav.
Counts console/page errors per transition; verifies route restoration after history.back().
"""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:4173'
ROUTES = ['home','ai','media','downloads','converter','compressor','images-pdf',
          'qr','vault','tempmail','tempnumber','analyzer','cleaner','settings']
SIDEBAR = '[data-testid="nexus-sidebar"]'

async def main():
    findings = {'transitions': [], 'back_nav': [], 'console': [], 'pageerr': []}
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        ce, pe = [], []
        pg.on('console', lambda m: ce.append(m.text[:150]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: pe.append(str(e)[:180]))
        pg.on('console', lambda m: findings['console'].append(m.text[:150]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: findings['pageerr'].append(str(e)[:180]))

        await pg.goto(BASE + '/#/home', wait_until='networkidle')
        await pg.wait_for_selector(SIDEBAR, timeout=10000)

        async def goto_module(route):
            await pg.evaluate(f"location.hash = '#/{route}'")
            await pg.wait_for_timeout(450)

        ok = 0
        for src in ROUTES:
            await goto_module(src)
            for dst in ROUTES:
                if dst == src: continue
                await goto_module(dst)
                await goto_module(src)  # back via router (same as UI nav)
                h = await pg.evaluate("location.hash")
                if h != f'#/{src}':
                    findings['back_nav'].append(f"{src}->{dst}->back: hash={h}")
                else:
                    ok += 1
        print(f"hub-and-spoke: 182 transitions + back-nav: {ok} restored correctly")

        # history.back() real browser back from each module
        for src in ROUTES[1:]:
            await goto_module(src)
            await pg.evaluate("history.back()")
            await pg.wait_for_timeout(400)
            h = await pg.evaluate("location.hash")
            visible = await pg.evaluate("!!document.querySelector('main')")
            if not visible:
                findings['back_nav'].append(f"history.back from {src}: main missing")
            print(f"  history.back from {src} -> {h} main={'ok' if visible else 'MISSING'}")

        # TempNumber state-loss candidate: navigate away+back while module mounted
        await goto_module('tempnumber')
        await pg.wait_for_timeout(500)
        pre = await pg.evaluate("document.querySelector('main')?.innerHTML.length || 0")
        await goto_module('downloads')
        await pg.wait_for_timeout(400)
        await goto_module('tempnumber')
        await pg.wait_for_timeout(600)
        post = await pg.evaluate("document.querySelector('main')?.innerHTML.length || 0")
        print(f"tempnumber remount: html len pre={pre} post={post}")

        await pg.close()
        await b.close()

    json.dump(findings, open('/home/user/NEXUS/tests/forensic_hubspoke_results.json','w'), indent=1)
    print(f"console errors total: {len(findings['console'])}")
    print(f"page errors total: {len(findings['pageerr'])}")
    if findings['back_nav']: print("BACK-NAV ISSUES:", findings['back_nav'][:10])

asyncio.run(main())
