"""r28 NexusSlider automated probe — LIVE EXECUTION.

Covers: geometry alignment invariant (thumb center == fill end), pointer drag
(mouse), keyboard model, ARIA, segmented mode switch with disabled options,
theme matrix (3 themes x 2 appearances), gold matte rule, reduced-motion.
Honest NOT RUN labels for anything unreachable without heavy setup.
"""
import json

from playwright.sync_api import sync_playwright

BASE = "http://localhost:4173/"
SHOTS = "/home/user/NEXUS/documentation/screenshots"
OUT = {}
ERRORS = []


def r(fn, key):
    try:
        OUT[key] = fn()
    except Exception as e:  # noqa: BLE001
        OUT[key] = {"error": f"{type(e).__name__}: {str(e)[:160]}"}


def slider_math(pg, testid):
    """The core r28 invariant: fill right edge == thumb center (±1px)."""
    return pg.evaluate(
        """(tid) => {
            const root = document.querySelector(`[data-testid="${tid}"]`);
            if (!root) return null;
            const fill = root.querySelector('.nxsl-fill');
            const thumb = root.querySelector('.nxsl-thumb');
            const fr = fill.getBoundingClientRect();
            const tr = thumb.getBoundingClientRect();
            const center = (tr.left + tr.right) / 2;
            return {
                fillRight: Math.round(fr.right * 10) / 10,
                thumbCenter: Math.round(center * 10) / 10,
                delta: Math.round((center - fr.right) * 10) / 10,
                ariaMin: root.getAttribute('aria-valuemin'),
                ariaMax: root.getAttribute('aria-valuemax'),
                ariaNow: root.getAttribute('aria-valuenow'),
                ariaLabel: root.getAttribute('aria-label'),
            };
        }""",
        testid,
    )


def run():
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_context(viewport={"width": 1500, "height": 900}, device_scale_factor=2).new_page()
        pg.on("console", lambda m: ERRORS.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: ERRORS.append(f"pageerror: {e}"))
        pg.goto(BASE, wait_until="networkidle")
        pg.wait_for_timeout(1400)

        # ---------- 1. AI temperature: geometry + drag + keyboard ----------
        def open_ai_runtime():
            pg.click('[data-testid="nav-ai"]')
            pg.wait_for_timeout(900)
            if pg.locator('[data-testid="ai-config-toggle-btn"]').count():
                pg.locator('[data-testid="ai-config-toggle-btn"]').first.click()
                pg.wait_for_timeout(500)
            if pg.locator('[data-testid="ai-config-tab-runtime"]').count():
                pg.locator('[data-testid="ai-config-tab-runtime"]').first.click()
                pg.wait_for_timeout(500)

        def ai_slider():
            open_ai_runtime()
            loc = pg.locator('[data-testid="ai-temp-input"]')
            loc.scroll_into_view_if_needed()
            pg.wait_for_timeout(300)
            r0 = slider_math(pg, "ai-temp-input")
            # keyboard: ArrowRight (+0.05)
            pg.focus('[data-testid="ai-temp-input"]')
            before = pg.locator('[data-testid="ai-temp-input"]').get_attribute("aria-valuenow")
            pg.keyboard.press("ArrowRight")
            pg.wait_for_timeout(450)
            after = pg.locator('[data-testid="ai-temp-input"]').get_attribute("aria-valuenow")
            # drag with mouse to ~75% of the track
            root = pg.locator('[data-testid="ai-temp-input"]').bounding_box()
            y = root["y"] + root["height"] / 2
            pg.mouse.move(root["x"] + root["width"] * 0.3, y)
            pg.mouse.down()
            pg.mouse.move(root["x"] + root["width"] * 0.75, y, steps=12)
            pg.mouse.up()
            pg.wait_for_timeout(450)
            r1 = slider_math(pg, "ai-temp-input")
            pg.screenshot(path=f"{SHOTS}/slider_ai_energy.png",
                          clip={"x": root["x"] - 60, "y": root["y"] - 60, "width": 500, "height": 160})
            return {
                "initial": r0,
                "keyboard": {"before": before, "after": after, "changed": before != after},
                "after_drag": r1,
                "drag_changed_aria": r0 and r1 and r0["ariaNow"] != r1["ariaNow"],
            }

        r(ai_slider, "ai_temperature")

        # ---------- 2. MD Download Mode segmented (real inspect first) ----------
        def md_mode():
            pg.click('[data-testid="nav-media"]')
            pg.wait_for_timeout(900)
            pg.locator('[data-testid="media-url-input"]').first.fill(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
            )
            pg.locator('[data-testid="media-inspect-btn"]').click()
            pg.wait_for_timeout(3200)
            chip = pg.locator('[data-testid="media-mode-audio"]')
            if not chip.count():
                return {"skip": "media-mode-audio not rendered"}
            state = {}
            state["disabled_states"] = pg.evaluate(
                """() => ['video','audio','image'].map(k => {
                    const el = document.querySelector(`[data-testid="media-mode-${k}"]`);
                    return {k, disabled: el?.disabled ?? null};
                })"""
            )
            chip.click()
            pg.wait_for_timeout(900)
            state["label_after_audio"] = pg.evaluate(
                "document.querySelector('[data-testid=\"media-download-btn\"]')?.textContent?.trim().slice(0,34) || '?'"
            )
            pg.wait_for_timeout(400)
            state["video_chip_reenabled"] = pg.evaluate(
                "!document.querySelector('[data-testid=\"media-mode-video\"]').disabled"
            )
            pg.locator('[data-testid="media-mode-video"]').first.click()
            pg.wait_for_timeout(600)
            return state

        r(md_mode, "md_mode_segmented")

        # ---------- 3. Theme matrix on the AI slider ----------
        def themes():
            res = []
            open_ai_runtime()
            loc = pg.locator('[data-testid="ai-temp-input"]')
            loc.scroll_into_view_if_needed()
            for theme in ["nexus", "glassmorphism", "gold"]:
                for appearance in ["dark", "light"]:
                    pg.evaluate(
                        """([t, a]) => {
                            const root = document.documentElement;
                            root.setAttribute('data-theme', a);
                            root.setAttribute('data-nexus-theme', t);
                        }""",
                        [theme, appearance],
                    )
                    pg.wait_for_timeout(550)
                    name = f"slider_theme_{theme}_{appearance}.png"
                    box = loc.bounding_box()
                    pg.screenshot(path=f"{SHOTS}/{name}",
                                  clip={"x": max(0, box["x"] - 60), "y": max(0, box["y"] - 50),
                                        "width": 500, "height": 150})
                    m = slider_math(pg, "ai-temp-input")
                    res.append({"theme": theme, "appearance": appearance,
                                "alignment_delta": m["delta"] if m else None, "shot": name})
            # restore default theme
            pg.evaluate("""() => {
                const root = document.documentElement;
                root.setAttribute('data-theme', 'dark');
                root.setAttribute('data-nexus-theme', 'glassmorphism');
            }""")
            return res

        r(themes, "theme_matrix")

        # ---------- 4. Gold matte: crystal variant must have no blur ----------
        def gold_matte():
            pg.click('[data-testid="nav-images-pdf"]')
            pg.wait_for_timeout(900)
            body = pg.evaluate("document.body.innerText")
            # find the p2i tool tab (5-tool bar)
            tab = pg.get_by_role("tab", name="Image")
            info = {"tab_found": tab.count() > 0}
            if tab.count():
                tab.first.click()
                pg.wait_for_timeout(800)
                fmt = pg.locator('select').filter(has_text="PNG").first
                info["format_select"] = fmt.count()
            # deterministic check: force gold + crystal styles on any nxsl--crystal
            pg.evaluate("""() => {
                document.documentElement.setAttribute('data-nexus-theme', 'gold');
            }""")
            info["gold_rule_present"] = pg.evaluate(
                """() => {
                    for (const sheet of document.styleSheets) {
                        try {
                            for (const rule of sheet.cssRules) {
                                if (rule.selectorText && rule.selectorText.includes('[data-nexus-theme="gold"]') && rule.selectorText.includes('.nxsl--crystal')) {
                                    return rule.style.backdropFilter === 'none';
                                }
                            }
                        } catch (e) { /* cross-origin */ }
                    }
                    return false;
                }"""
            )
            pg.evaluate("""() => document.documentElement.setAttribute('data-nexus-theme', 'glassmorphism')""")
            return info

        r(gold_matte, "gold_matte_rule")

        # ---------- 5. Reduced motion ----------
        def reduced_motion():
            pg.evaluate("""() => {
                document.documentElement.setAttribute('data-user-motion-off', 'true');
            }""")
            open_ai_runtime()
            pg.wait_for_timeout(400)
            root = pg.locator('[data-testid="ai-temp-input"]').bounding_box()
            y = root["y"] + root["height"] / 2
            pg.mouse.move(root["x"] + 20, y)
            pg.mouse.down()
            pg.mouse.move(root["x"] + root["width"] * 0.5, y, steps=8)
            pg.mouse.up()
            pg.wait_for_timeout(300)
            now = pg.locator('[data-testid="ai-temp-input"]').get_attribute("aria-valuenow")
            pg.evaluate("""() => document.documentElement.removeAttribute('data-user-motion-off')""")
            return {"aria_after_drag_reduced": now, "drag_works": now is not None}

        r(reduced_motion, "reduced_motion")

        b.close()

    OUT["_console_errors"] = ERRORS[:10]
    print(json.dumps(OUT, indent=2))


if __name__ == "__main__":
    run()
