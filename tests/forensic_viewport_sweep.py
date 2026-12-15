"""NEX-5 viewport sweep: nexus dark @ 1440/1100/950/768 — overflow + spills + console."""
import asyncio, json
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:4173'
ROUTES = ['home','ai','media','downloads','converter','compressor','images-pdf',
          'qr','vault','tempmail','tempnumber','analyzer','cleaner','settings']
VPS = [(1440,900),(1100,800),(950,760),(768,700)]

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        findings = {}
        console_errs, page_errs = [], []
        for W, H in VPS:
            pg = await b.new_page(viewport={'width': W, 'height': H})
            pg.on('console', lambda m: console_errs.append(f"[{W}] {m.text[:140]}") if m.type == 'error' else None)
            pg.on('pageerror', lambda e: page_errs.append(f"[{W}] {str(e)[:160]}"))
            await pg.goto(BASE + '/#/home', wait_until='networkidle')
            await pg.wait_for_selector('[data-testid="nexus-sidebar"]', timeout=10000)
            for route in ROUTES:
                await pg.goto(f"{BASE}/#/{route}", wait_until='networkidle')
                await pg.wait_for_timeout(600)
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
                      spills.push(`${el.tagName}.${String(el.className).slice(0,36)} r=${Math.round(r.right)}`);
                      if (spills.length >= 4) break;
                    }
                  }
                  return { overX, spills };
                }""")
                key = f"{W}x{H}/{route}"
                if probe['overX'] > 2 or probe['spills']:
                    findings[key] = probe
            await pg.close()
        print(f"console errors: {len(console_errs)}, page errors: {len(page_errs)}")
        for e in console_errs[:8]: print("  CE:", e)
        for e in page_errs[:8]: print("  PE:", e)
        print(f"\nVIEWPORT findings: {len(findings)}")
        for k, v in findings.items():
            print(f"  {k}: overX={v['overX']} spills={v['spills']}")
        json.dump(findings, open('/home/user/NEXUS/tests/forensic_viewport_results.json','w'), indent=1)
        await b.close()

asyncio.run(main())
