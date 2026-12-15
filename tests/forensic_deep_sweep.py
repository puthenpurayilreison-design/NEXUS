"""NEX-5 deep interaction sweep: click/toggle per-module UI controls, capture errors.
Runs nexus-dark at 1440/1100/768 + reduced-motion setting + 6-theme screenshots.
Only exercises UI state transitions (tabs, toggles, panels) — no destructive backend ops.
"""
import asyncio, json
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:4173'
ROUTES = ['home','ai','media','downloads','converter','compressor','images-pdf',
          'qr','vault','tempmail','tempnumber','analyzer','cleaner','settings']
SIDEBAR = '[data-testid="nexus-sidebar"]'
# Label fragments that imply destructive/backend-op actions — never clicked here.
FORBIDDEN = ['delete','remove','cancel','clear','execute','clean now','purge','restore',
             'stop','unlock','wipe','reset','erase','start','run scan','convert','compress',
             'download','export','import','save','generate','order','buy','pay','reboot',
             'shutdown','optimize','repair','vacuum']

async def collect_clickables(pg):
    return await pg.evaluate("""() => {
      const bad = ["delete", "remove", "cancel", "clear", "execute", "clean now", "purge", "restore", "stop", "unlock", "wipe", "reset", "erase", "start", "run scan", "convert", "compress", "download", "export", "import", "save", "generate", "order", "buy", "pay", "reboot", "shutdown", "optimize", "repair", "vacuum"];
      const out = [];
      const seen = new Set();
      const root = document.querySelector('main');
      if (!root) return out;
      for (const el of root.querySelectorAll('[role="tab"], button, [data-testid]')) {
        if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
        const label = (el.textContent || el.getAttribute('aria-label') || '').trim().toLowerCase().slice(0, 48);
        if (!label && el.getAttribute('role') !== 'tab') continue;
        if (bad.some(b => label.includes(b))) continue;
        const key = el.tagName + '|' + label;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ tag: el.tagName, label });
        if (out.length >= 26) break;
      }
      return out;
    }""")

async def click_by_label(pg, label):
    sel = label.replace('"', '\\"')
    ok = await pg.evaluate("""(lbl) => {
      const root = document.querySelector('main');
      const cands = [...root.querySelectorAll('[role="tab"], button, [data-testid]')];
      const el = cands.find(e =>
        (e.textContent || e.getAttribute('aria-label') || '').trim().toLowerCase() === lbl);
      if (!el) return false;
      el.click();
      return true;
    }""", label)
    return ok

async def sweep(pg, tag, findings):
    for route in ROUTES:
        await pg.evaluate(f"location.hash = '#/{route}'")
        await pg.wait_for_timeout(650)
        clickables = await collect_clickables(pg)
        for c in clickables:
            err_before = len(findings['console']) + len(findings['pageerr'])
            clicked = await click_by_label(pg, c['label'])
            if not clicked: continue
            await pg.wait_for_timeout(180)
            # return state sanity: main must still exist
            main_ok = await pg.evaluate("!!document.querySelector('main')")
            if not main_ok:
                findings['dead_main'].append(f"{tag}/{route}: '{c['label']}'")
                await pg.goto(BASE + f'/#/{route}', wait_until='networkidle')
            await pg.wait_for_timeout(80)
        # post-module overflow check
        probe = await pg.evaluate("""() => ({
          overX: document.documentElement.scrollWidth - document.documentElement.clientWidth
        })""")
        if probe['overX'] > 2:
            findings['overflow'].append(f"{tag}/{route}: {probe['overX']}px")

async def main():
    findings = {'console': [], 'pageerr': [], 'dead_main': [], 'overflow': []}
    async with async_playwright() as pw:
        b = await pw.chromium.launch()

        # 1. normal motion, 3 viewports
        for W, H in [(1440, 900), (1100, 800), (768, 700)]:
            ctx = await b.new_context(viewport={'width': W, 'height': H})
            pg = await ctx.new_page()
            pg.on('console', lambda m: findings['console'].append(f"[{W}] {m.text[:130]}") if m.type == 'error' else None)
            pg.on('pageerror', lambda e: findings['pageerr'].append(f"[{W}] {str(e)[:150]}"))
            await pg.goto(BASE + '/#/home', wait_until='networkidle')
            await pg.wait_for_selector(SIDEBAR, timeout=10000)
            await sweep(pg, f"nexus-dark@{W}", findings)
            await ctx.close()

        # 2. reduced-motion (app's own setting mechanism) @1440
        await b.close()
        b = await pw.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        pg = await ctx.new_page()
        pg.on('console', lambda m: findings['console'].append(f"[rm] {m.text[:130]}") if m.type == 'error' else None)
        pg.on('pageerror', lambda e: findings['pageerr'].append(f"[rm] {str(e)[:150]}"))
        await pg.goto(BASE + '/#/settings', wait_until='networkidle')
        await pg.wait_for_selector(SIDEBAR, timeout=10000)
        rpc = """async (v) => {
          const r = await fetch('/api/rpc', { method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cmd: 'settings_save', args: { settings: {
              theme_id: 'nexus', theme: 'dark', reduced_motion: v } } }) });
          return await r.json();
        }"""
        res = await pg.evaluate(rpc, True)
        if not res.get('ok'):
            print("WARN: settings_save reduced_motion=true →", res)
        await pg.goto(BASE + '/#/home', wait_until='networkidle')
        await pg.wait_for_timeout(400)
        await pg.evaluate("location.reload()")
        await pg.wait_for_timeout(1200)
        rm_attr = await pg.evaluate("document.documentElement.getAttribute('data-reduced-motion')")
        print(f"reduced-motion attr: {rm_attr}")
        await sweep(pg, "reduced-motion", findings)

        # 3. 6-theme screenshots @1440
        themes = [('nexus','dark'),('nexus','light'),('glassmorphism','dark'),
                  ('glassmorphism','light'),('gold','dark'),('gold','light')]
        shots = 0
        for tid, t in themes:
            await pg.evaluate(rpc, False) if False else None
            res = await pg.evaluate(rpc if False else """async ({tid, t}) => {
              const r = await fetch('/api/rpc', { method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ cmd: 'settings_save', args: { settings: {
                  theme_id: tid, theme: t, reduced_motion: true } } }) });
              return await r.json();
            }""", {'tid': tid, 't': t})
            if not res.get('ok'):
                print(f"WARN theme save {tid}/{t}: {res}")
            for route in ROUTES:
                await pg.goto(BASE + f'/#/{route}', wait_until='networkidle')
                await pg.wait_for_timeout(420)
                await pg.screenshot(path=f'/home/user/NEXUS/tests/theme_shots/{tid}-{t}-{route}.png')
                shots += 1
        print(f"screenshots: {shots}")
        await ctx.close()
        await b.close()

    json.dump(findings, open('/home/user/NEXUS/tests/forensic_deep_results.json','w'), indent=1)
    print(f"console errors: {len(findings['console'])}")
    print(f"page errors: {len(findings['pageerr'])}")
    print(f"dead main: {len(findings['dead_main'])}")
    print(f"overflow: {len(findings['overflow'])}")
    for k in ('dead_main','overflow'):
        for e in findings[k][:12]: print(f"  {k}: {e}")
    for e in findings['pageerr'][:10]: print(f"  PE: {e}")
    for e in findings['console'][:10]: print(f"  CE: {e}")

asyncio.run(main())
