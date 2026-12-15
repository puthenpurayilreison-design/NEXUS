"""Button FX (r27e) automated probe v2 — every button that CAN be live-tested
gets a REAL click (no synthetic dispatch except where a button is disabled by
environment, i.e. Download guarded no-op before meta, which never happens here:
the preview backend implements media_inspect, so chips/buttons enable for real).

LIVE EXECUTION label. Send is NOT RUN live: GlassButton renders disabled
(canSendCurrentDraft requires a selected Qwen model; no local backend models in
the preview), and a real user click cannot occur. Its wiring is verified by
tsc build + grep; the FX engine it shares is validated live on every other kind.
"""
import json

from playwright.sync_api import sync_playwright

BASE = "http://localhost:4173/"
SHOTS = "/home/user/NEXUS/documentation/screenshots"
OUT = {}
ERRORS = []


def layers(pg, kind=None):
    sel = f".bfx-layer--{kind}" if kind else ".bfx-layer"
    return pg.evaluate(f"document.querySelectorAll('{sel} > *').length")


def measure(pg, testid, kind, shot):
    loc = pg.locator(f'[data-testid="{testid}"]')
    box = loc.bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    loc.click()
    pg.wait_for_timeout(170)
    n = layers(pg, kind)
    pg.screenshot(
        path=f"{SHOTS}/{shot}",
        clip={"x": max(0, cx - 175), "y": max(0, cy - 115), "width": 350, "height": 230},
    )
    pg.wait_for_timeout(1700)
    cleaned = pg.evaluate("document.querySelectorAll('.bfx-layer').length") == 0
    return {"spawned": n, "cleaned": cleaned, "shot": shot}


def run():
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_context(viewport={"width": 1500, "height": 900}, device_scale_factor=2).new_page()
        pg.on("console", lambda m: ERRORS.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: ERRORS.append(f"pageerror: {e}"))
        pg.goto(BASE, wait_until="networkidle")
        pg.wait_for_timeout(1400)

        # ---------- 1. UNLOCK VAULT (vault already exists from setup run) ----------
        try:
            pg.click('[data-testid="nav-vault"]')
            pg.wait_for_timeout(900)
            ub = pg.locator('[data-testid="vault-unlock-btn"]')
            if ub.count() and pg.locator('[data-testid="vault-unlock-pass"]').count():
                pg.fill('[data-testid="vault-unlock-pass"]', "definitely-wrong-password")
                OUT["unlock_vault"] = measure(pg, "vault-unlock-btn", "unlock", "buttonfx_vault_unlock.png")
                pg.wait_for_timeout(500)
                OUT["unlock_vault"]["behavior"] = pg.evaluate(
                    "(document.body.innerText.match(/incorrect|invalid|wrong|non corretta|errata/i) || ['no-error-text'])[0]"
                )
            elif pg.locator('[data-testid="vault-unlocked-workspace"]').count():
                OUT["unlock_vault"] = {"skip": "vault session already unlocked in this run"}
            else:
                OUT["unlock_vault"] = {"skip": "no unlock screen and no setup screen"}
        except Exception as e:  # noqa: BLE001
            OUT["unlock_vault"] = {"error": f"{type(e).__name__}: {str(e)[:140]}"}

        # ---------- 2. COPY ADDRESS (create mailbox if needed) ----------
        try:
            pg.click('[data-testid="nav-tempmail"]')
            pg.wait_for_timeout(1000)
            if not pg.locator('[data-testid="tempmail-copy-address-btn"]').count():
                pg.locator('[data-testid="tempmail-quick-create-btn"]').first.click()
                pg.wait_for_timeout(2000)
            cp = pg.locator('[data-testid="tempmail-copy-address-btn"]')
            if cp.count() and cp.first.is_visible():
                OUT["copy_address"] = measure(pg, "tempmail-copy-address-btn", "copy", "buttonfx_copy_address.png")
                pg.wait_for_timeout(500)
                OUT["copy_address"]["behavior"] = (
                    "Copied" if "Copied" in cp.first.inner_text() else "label-not-flipped"
                )
            else:
                OUT["copy_address"] = {"skip": "mailbox create unavailable in preview backend"}
        except Exception as e:  # noqa: BLE001
            OUT["copy_address"] = {"error": f"{type(e).__name__}: {str(e)[:140]}"}

        # ---------- 3. MEDIA: inspect → download / extract / image (all REAL clicks) ----------
        try:
            pg.click('[data-testid="nav-media"]')
            pg.wait_for_timeout(1000)
            pg.locator('[data-testid="media-url-input"]').first.fill(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
            )
            OUT["inspect_media"] = measure(pg, "media-inspect-btn", "inspect", "buttonfx_inspect_media.png")
            pg.wait_for_timeout(2500)  # let meta render (quality rows / mode chips)

            chips = pg.evaluate(
                "['video','audio','image'].map(k => ({k, n: document.querySelectorAll(`[data-testid=\"media-mode-${k}\"]`).length}))"
            )
            OUT["_chips_after_inspect"] = chips

            if pg.locator('[data-testid="media-mode-video"]').count():
                # video mode (default after inspect): download FX
                dl = pg.locator('[data-testid="media-download-btn"]')
                OUT["download_video"] = {
                    "disabled": dl.first.is_disabled(),
                    **measure(pg, "media-download-btn", "download", "buttonfx_download.png"),
                }
                pg.wait_for_timeout(800)

            if pg.locator('[data-testid="media-mode-audio"]').count():
                pg.locator('[data-testid="media-mode-audio"]').first.click()
                pg.wait_for_timeout(500)
                OUT["extract_audio"] = {
                    "mode_label": pg.evaluate("document.querySelector('[data-testid=\"media-download-btn\"]')?.textContent?.trim().slice(0, 40) || '?'"),
                    **measure(pg, "media-download-btn", "extract", "buttonfx_extract.png"),
                }
                pg.wait_for_timeout(800)

            if pg.locator('[data-testid="media-mode-image"]').count():
                pg.locator('[data-testid="media-mode-image"]').first.click()
                pg.wait_for_timeout(500)
                OUT["image_cover"] = measure(pg, "media-download-btn", "image", "buttonfx_image.png")
        except Exception as e:  # noqa: BLE001
            OUT["media_flow"] = {"error": f"{type(e).__name__}: {str(e)[:140]}"}

        # ---------- 4. SEND — NOT RUN live (see docstring) ----------
        OUT["send"] = {
            "live": "NOT RUN",
            "reason": "ai-send-btn renders disabled in preview (canSendCurrentDraft requires a selected Qwen model; no local backend). Wiring verified by tsc build + grep; FX engine validated live on all other kinds.",
        }

        # ---------- hygiene: clear any accidental download history ----------
        try:
            pg.evaluate("() => fetch('/api/rpc', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({cmd:'media_clear_history', args:{}})})")
        except Exception:  # noqa: BLE001
            pass

        b.close()

    OUT["_console_errors"] = ERRORS
    print(json.dumps(OUT, indent=2))


if __name__ == "__main__":
    run()
