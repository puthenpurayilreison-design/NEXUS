#!/bin/bash
# browser_e2e.sh <repo-root>
# Runs the qa-1.0.0.42 browser suites (all modules except PC Analyzer, which
# changed shared parts and is intentionally skipped for 1.0.0.42) against a
# freshly built debug host. Prints one summary line per suite and exits
# non-zero if any suite reports failures or crashes.
set -uo pipefail
REPO="$(cd "$1" && pwd)"
QA="$REPO/qa-1.0.0.42"
cd "$QA" || exit 90
export LANG=C.UTF-8 LC_ALL=C.UTF-8
export HOME="${HOME:-/home/runner}"

# --- Claude's fixed paths -> this machine (README section 0) ---
sed -i "s#/home/claude/nexus#$REPO#g; s#/home/claude/qa#$QA#g; s#/home/claude/target#$REPO/application/backend/target#g" \
  ./*.mjs ./*.sh ./wine/*.sh 2>/dev/null || true
sed -i "s#createRequire('/opt/npm-tools/node_modules/')#createRequire('$REPO/application/frontend/node_modules/')#" lib.mjs

# --- chrome: prefer the system Google Chrome, fall back to playwright's chromium ---
if [ ! -x /usr/bin/google-chrome ] && [ ! -x /usr/bin/google-chrome-stable ]; then
  CHROME_PATH="$(cd "$REPO/application/frontend" && node -e "console.log(require('playwright').chromium.executablePath())" 2>/dev/null || true)"
  if [ -n "$CHROME_PATH" ] && [ -x "$CHROME_PATH" ]; then
    sed -i "s#/usr/bin/google-chrome#$CHROME_PATH#g" lib.mjs
    echo "google-chrome absent -> playwright chromium: $CHROME_PATH"
  else
    echo "WARNING: no chrome binary found (suites will fail at launch)"
  fi
fi

# --- python deps used by qr_real / fixtures ---
python3 -m pip install --quiet --disable-pip-version-check \
  pillow qrcode opencv-python-headless numpy cairosvg yt-dlp pypdf zxing-cpp 2>/dev/null || \
python3 -m pip install --user --quiet --disable-pip-version-check \
  pillow qrcode opencv-python-headless numpy cairosvg yt-dlp pypdf zxing-cpp

# --- fixtures (cv/ + fake site + slow root) ---
bash "$REPO/scripts/ci/mkfixtures.sh" "$QA" || { echo "FIXTURES FAILED"; exit 91; }

# --- servers: slow.py on 8898, fake site on 8899 ---
pkill -f "slow.py" 2>/dev/null || true
pkill -f "http.server 8899" 2>/dev/null || true
python3 slow.py "$QA" > /tmp/slow.log 2>&1 &
python3 -m http.server 8899 --bind 127.0.0.1 --directory "$QA/site" > /tmp/site.log 2>&1 &
sleep 1

BIN="$REPO/application/backend/target/debug/nexus-host"
[ -x "$BIN" ] || { echo "missing debug host at $BIN"; exit 92; }

SUMMARY="/tmp/e2e-summary.txt"; : > "$SUMMARY"
FAIL_TOTAL=0

start_host() { # start_host <port> <datadir>
  pkill -f "nexus-host" 2>/dev/null || true
  # wait until the old port is really free, otherwise the new host binds a random one
  for _ in $(seq 1 20); do
    curl -s --noproxy '*' "http://127.0.0.1:$1/api/health" >/dev/null 2>&1 || break
    sleep 0.5
  done
  BIN="$BIN" bash start.sh "$1" "$2" "$REPO/application/frontend/web-bundle" >/dev/null 2>&1
  export BASE="http://127.0.0.1:$1"
  if curl -s --noproxy '*' "$BASE/api/health" >/dev/null 2>&1; then
    echo "host $1 ($2): HEALTH OK"
  else
    echo "host $1 ($2): HEALTH FAILED"
    echo "--- host log $2/../host-$1.log ---"
    tail -n 30 "$2/../host-$1.log" 2>/dev/null || echo "(no host log)"
    echo "--- end host log ---"
  fi
  sleep 1
  node seed.mjs >> /tmp/seed.log 2>&1 || echo "seed.mjs FAILED (see /tmp/seed.log)"
}

run_suite() { # run_suite <name> <timeout-seconds> [retries]
  local name="$1" t="$2" retry="${3:-0}" log="/tmp/suite-$1.log" code bad attempt=1
  echo "=== suite: $name (timeout ${t}s) ==="
  while : ; do
    timeout "$t" node "$name.mjs" > "$log" 2>&1
    code=$?
    bad=$(grep -oE '[0-9]+ failed' "$log" | tail -1 | grep -oE '[0-9]+' || echo "?")
    if { [ "$code" = "0" ] && [ "$bad" = "0" ]; } || [ "$attempt" -gt "$retry" ]; then break; fi
    echo "=== $name: attempt $attempt failed (exit=$code, bad=$bad) — flaky-guard retry ==="
    attempt=$((attempt + 1))
    rm -rf "$QA/mdata/Nexus-Videos"  # the second try must find the same empty folder
    sleep 5
  done
  tail -n 10 "$log"
  # surface every failed assertion of the suite in the aggregate output
  grep -E '^(FAILED| *FAIL)' "$log" | head -n 25 | sed 's/^/!! /' || true
  local counts
  counts=$(grep -oE '[0-9]+ ok, [0-9]+ failed' "$log" | tail -1)
  if [ "$attempt" -gt 1 ]; then echo "$name: attempts=$attempt" >> "$SUMMARY"; fi
  if [ "$code" != "0" ]; then
    echo "$name: CRASH exit=$code" >> "$SUMMARY"; FAIL_TOTAL=$((FAIL_TOTAL+1))
  elif [ "$bad" = "0" ]; then
    echo "$name: PASS (${counts:-no summary})" >> "$SUMMARY"
  else
    echo "$name: FAIL (${counts:-no summary})" >> "$SUMMARY"; FAIL_TOTAL=$((FAIL_TOTAL+1))
  fi
}

# 1. converter + compressor
start_host 4173 "$QA/d-files"
run_suite files_real 600

# 2. pdf studio
start_host 4173 "$QA/d-pdf"
run_suite pdf_real 600

# 3. qr studio
start_host 4173 "$QA/d-qr"
run_suite qr_real 600

# 4. media downloader (page + batch against the fake site)
start_host 4173 "$QA/d-media"
run_suite media_real 900

# 5. media engine api (fresh empty video folder)
start_host 4173 "$QA/d-mediaapi"
run_suite media_api 900 1

# 6. download manager
start_host 4173 "$QA/d-dl"
run_suite dl_real 900

# the pages redone in 1.0.0.43, and the credits
start_host 4173 "$QA/d-pages"
run_suite pages43 400 1
run_suite credits43 200 1

# 7. private vault (own host on 4180, fresh data)
start_host 4180 "$QA/h2/d"
run_suite vault_real 900

# 8. system cleaner (own host on 4186, made-up home)
pkill -f "nexus-host" 2>/dev/null || true; sleep 1
python3 mkhome.py "$QA/h3/home" || true
bash mkauto.sh || true
bash start3.sh > /tmp/start3.log 2>&1
export BASE="http://127.0.0.1:4186"
sleep 2
run_suite clean_real 900

pkill -f "nexus-host" 2>/dev/null || true
pkill -f "slow.py" 2>/dev/null || true
pkill -f "http.server 8899" 2>/dev/null || true

echo "=== E2E SUMMARY ==="
cat "$SUMMARY"
echo "E2E_FAIL_TOTAL=$FAIL_TOTAL"
exit "$(( FAIL_TOTAL > 0 ))"
