import asyncio, json, sys
sys.path.insert(0, '/home/user/NEXUS/tests')
from playwright.async_api import async_playwright
from forensic_deep_sweep import collect_clickables, click_by_label, sweep, BASE, SIDEBAR

async def main():
    findings = {'console': [], 'pageerr': [], 'dead_main': [], 'overflow': []}
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        pg.on('console', lambda m: findings['console'].append(m.text[:130]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: findings['pageerr'].append(str(e)[:150]))
        await pg.goto(BASE + '/#/settings', wait_until='networkidle')
        await pg.wait_for_selector(SIDEBAR, timeout=10000)
        cur = await pg.evaluate("""async () => {
          const r = await fetch('/api/rpc', {method:'POST', headers:{'content-type':'application/json'},
            body: JSON.stringify({cmd:'settings_get', args:{}})});
          const j = await r.json(); return j.ok ? j.data : null;
        }""")
        s = dict(cur); s['reduced_motion'] = True
        r = await pg.evaluate("""async (s) => {
          const r = await fetch('/api/rpc', {method:'POST', headers:{'content-type':'application/json'},
            body: JSON.stringify({cmd:'settings_save', args:s})});
          return await r.json();
        }""", s)
        assert r.get('ok'), r
        await pg.goto(BASE + '/#/home'); await pg.evaluate("location.reload()"); await pg.wait_for_timeout(1200)
        print("attr:", await pg.evaluate("document.documentElement.getAttribute('data-reduced-motion')"))
        await sweep(pg, "reduced-motion", findings)
        # restore
        s2 = dict(cur); s2['reduced_motion'] = False
        await pg.evaluate("""async (s) => {
          await fetch('/api/rpc', {method:'POST', headers:{'content-type':'application/json'},
            body: JSON.stringify({cmd:'settings_save', args:s})});
        }""", s2)
        await ctx.close(); await b.close()
    print(f"console errors: {len(findings['console'])}, page errors: {len(findings['pageerr'])}, dead: {len(findings['dead_main'])}, overflow: {len(findings['overflow'])}")

asyncio.run(main())
