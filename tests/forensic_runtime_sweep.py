"""NEX-5 forensic sweep: 6 themes x 14 routes — console errors, page errors,
horizontal overflow, viewport spills."""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:4173'
ROUTES = ['home','ai','media','downloads','converter','compressor','images-pdf',
          'qr','vault','tempmail','tempnumber','analyzer','cleaner','settings']
THEMES = [('nexus','dark'),('nexus','light'),('glassmorphism','dark'),
          ('glassmorphism','light'),('gold','dark'),('gold','light')]

async def get_settings(pg):
    return await pg.evaluate("""async () => {
      const { invoke } = window.__TAURI_INTERNALS__ ? {} : { invoke: null };
      const res = await fetch('/api/rpc', { method: 'POST', headers: {'content-type':'application/json'},
        body: JSON.stringify({ cmd: 'settings_get', args: {} }) }).catch(() => null);
      if (res && res.ok) { const j = await res.json(); return j.ok ? j.data : null; }
      return null;
    }""")

async def save_settings(pg, s, theme_id, mode):
    s2 = dict(s); s2['theme_id'] = theme_id; s2['theme'] = mode
    await pg.evaluate("""async (s) => {
      const r = await fetch('/api/rpc', { method: 'POST', headers: {'content-type':'application/json'},
        body: JSON.stringify({ cmd: 'settings_save', args: s }) });
      return r.status;
    }""", s2)

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        console_errs, page_errs = [], []
        pg.on('console', lambda m: console_errs.append(f"[{m.type}] {m.text[:140]}") if m.type == 'error' else None)
        pg.on('pageerror', lambda e: page_errs.append(str(e)[:160]))
        await pg.goto(BASE + '/#/home', wait_until='networkidle')
        await pg.wait_for_selector('[data-testid="nexus-sidebar"]', timeout=10000)

        s = await get_settings(pg)
        print("settings_get via /api/rpc:", "OK" if s else "FAILED", flush=True)
        if s:
            print("  theme fields:", {k: s[k] for k in s if 'theme' in k or 'mode' in k or 'appearance' in k}, flush=True)

        results = {}
        if s:
            for theme_id, mode in THEMES:
                await save_settings(pg, s, theme_id, mode)
                await pg.wait_for_timeout(450)
                attrs = await pg.evaluate("""() => ({
                  t: document.documentElement.getAttribute('data-nexus-theme'),
                  m: document.documentElement.getAttribute('data-theme') })""")
                for route in ROUTES:
                    key = f"{theme_id}/{mode}/{route}"
                    await pg.goto(f"{BASE}/#/{route}", wait_until='networkidle')
                    await pg.wait_for_timeout(650)
                    probe = await pg.evaluate("""() => {
                      const doc = document.documentElement;
                      const overX = doc.scrollWidth - doc.clientWidth;
                      const spills = [];
                      const W = window.innerWidth, H = window.innerHeight;
                      for (const el of document.querySelectorAll('body *')) {
                        const r = el.getBoundingClientRect();
                        if (r.width > 40 && r.height > 8 && (r.right > W + 6 || r.left < -6) &&
                            getComputedStyle(el).position !== 'fixed') {
                          const cs = getComputedStyle(el);
                          if (cs.visibility === 'hidden' || cs.display === 'none') continue;
                          spills.push(`${el.tagName}.${String(el.className).slice(0,40)} right=${Math.round(r.right)}`);
                          if (spills.length >= 5) break;
                        }
                      }
                      return { overX, spills, scrollH: doc.scrollHeight };
                    }""")
                    results[key] = probe
        else:
            print("cannot switch themes via RPC — check /api/rpc route", flush=True)

        print(f"\nconsole errors total: {len(console_errs)}, page errors: {len(page_errs)}", flush=True)
        for e in console_errs[:10]: print("  CE:", e, flush=True)
        for e in page_errs[:10]: print("  PE:", e, flush=True)
        over = {k: v for k, v in results.items() if v['overX'] > 2 or v['spills']}
        print(f"\nOVERFLOW/SPILL findings: {len(over)} / {len(results)} combos", flush=True)
        for k, v in list(over.items())[:25]:
            print(f"  {k}: overX={v['overX']} spills={v['spills']}", flush=True)
        json.dump({'console': console_errs, 'page': page_errs, 'overflows': over},
                  open('/home/user/NEXUS/tests/forensic_sweep_results.json', 'w'), indent=1)
        await b.close()

asyncio.run(main())
