#!/bin/bash
# browser_e2e.sh <repo-root> [suite]     (simpler: ./nexus test [suite])
# Runs the browser suites of qa/ (all pages except PC Analyzer) against the debug
# host. One line per suite at the end; exits non-zero if one fails.
set -uo pipefail
REPO="$(cd "$1" && pwd)"
QA="$(bash "$REPO/scripts/ci/qa_copy.sh")"
ONLY="${2:-}"  # one suite, some ("media_real pages"), or all of them
cd "$QA" || exit 90
export LANG=C.UTF-8 LC_ALL=C.UTF-8
export HOME="${HOME:-/home/runner}"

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
  pillow qrcode opencv-python-headless numpy cairosvg yt-dlp pypdf zxing-cpp openpyxl icalendar recurring-ical-events 2>/dev/null || \
python3 -m pip install --user --quiet --disable-pip-version-check \
  pillow qrcode opencv-python-headless numpy cairosvg yt-dlp pypdf zxing-cpp openpyxl icalendar recurring-ical-events

# --- fixtures (cv/ + fake site + slow root) ---
bash "$REPO/scripts/ci/mkfixtures.sh" "$QA" || { echo "FIXTURES FAILED"; exit 91; }

# --- servers: slow.py on 8898, fake site on 8899 ---
pkill -f "slow.py" 2>/dev/null || true
pkill -f "http.server 8899" 2>/dev/null || true
python3 slow.py "$QA" > /tmp/slow.log 2>&1 &
python3 -m http.server 8899 --bind 127.0.0.1 --directory "$QA/site" > /tmp/site.log 2>&1 &
sleep 1

BIN="${CARGO_TARGET_DIR:-$REPO/application/backend/target}/debug/nexus-host"
[ -x "$BIN" ] || { echo "missing debug host at $BIN"; exit 92; }

NEXT=""; LAST=""
SUMMARY="/tmp/e2e-summary.txt"; : > "$SUMMARY"; : > /tmp/e2e-wrong.txt
FAIL_TOTAL=0

start_host() { # start_host <port> <datadir>
  NEXT="$1 $2"  # the host starts with the first suite that really runs
}

really_start() {
  LAST="$NEXT"; set -- $NEXT; NEXT=""
  pkill -x nexus-host 2>/dev/null || true
  # wait until the old port is really free, otherwise the new host binds a random one
  for _ in $(seq 1 20); do
    curl -s --noproxy '*' "http://127.0.0.1:$1/api/health" >/dev/null 2>&1 || break
    sleep 0.5
  done
  case "$2" in "$QA"/*) rm -rf "$2" ;; esac  # always from zero, also the second time
  rm -rf "$QA/mdata/Nexus-Videos"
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

run_suite() { # run_suite <name> <timeout-seconds> [retries] [fresh: the second try finds an engine just started]
  local name="$1" t="$2" retry="${3:-0}" fresh="${4:-}" log="/tmp/suite-$1.log" code bad attempt=1 began=$SECONDS
  if [ -n "$ONLY" ] && [[ " $ONLY " != *" $name "* ]]; then return; fi
  if [ -n "$NEXT" ]; then really_start; fi
  echo "=== suite: $name (timeout ${t}s) ==="
  while : ; do
    timeout "$t" node "$name.mjs" > "$log" 2>&1
    code=$?
    bad=$(grep -oE '[0-9]+ failed' "$log" | tail -1 | grep -oE '[0-9]+' || echo "?")
    if { [ "$code" = "0" ] && [ "$bad" = "0" ]; } || [ "$attempt" -gt "$retry" ]; then break; fi
    echo "=== $name: attempt $attempt failed (exit=$code, bad=$bad) — flaky-guard retry ==="
    grep -hE '^ *FAIL|FAILED|Error:' "$log" | head -n 8 | cut -c1-300 | sed 's/^/   first try: /' || true
    tail -n 12 "$log" | cut -c1-240 | sed 's/^/   first try | /'; cp "$log" "/tmp/suite-$name-first.log"
    attempt=$((attempt + 1))
    rm -rf "$QA/mdata/Nexus-Videos"  # the second try must find the same empty folder
    sleep 5
    if [ -n "$fresh" ]; then NEXT="$LAST"; really_start; fi
  done
  tail -n 10 "$log"
  # surface every failed assertion of the suite in the aggregate output
  grep -E '^(FAILED| *FAIL)' "$log" | head -n 25 | sed 's/^/!! /' || true
  local counts
  counts=$(grep -oE '[0-9]+ ok, [0-9]+ failed' "$log" | tail -1)
  if [ "$attempt" -gt 1 ]; then echo "$name: attempts=$attempt" >> "$SUMMARY"; fi
  if [ "$code" != "0" ] || [ "$bad" != "0" ]; then { echo "--- the end of $name ---"; tail -n 25 "$log" | cut -c1-700; } >> /tmp/e2e-wrong.txt; fi
  if [ "$code" != "0" ]; then
    echo "$name: CRASH exit=$code in $((SECONDS-began)) s" >> "$SUMMARY"; FAIL_TOTAL=$((FAIL_TOTAL+1))
  elif [ "$bad" = "0" ]; then
    echo "$name: PASS (${counts:-no summary}) in $((SECONDS-began)) s" >> "$SUMMARY"
  else
    echo "$name: FAIL (${counts:-no summary}) in $((SECONDS-began)) s" >> "$SUMMARY"; FAIL_TOTAL=$((FAIL_TOTAL+1))
  fi
}

# File and AI services are fakes on loopback, in this process tree.
if [ -z "$ONLY" ] || [[ " $ONLY " == *" transfers "* || " $ONLY " == *" send_more "* || " $ONLY " == *" humanizer "* || " $ONLY " == *" myai "* || " $ONLY " == *" imgworkshop "* || " $ONLY " == *" photo "* ]]; then
  export NEXUS_ADDY_URL="http://127.0.0.1:8897"
  export NEXUS_LITTERBOX_URL="$NEXUS_ADDY_URL/litter" NEXUS_PIXELDRAIN_URL="$NEXUS_ADDY_URL/pixel" NEXUS_TEST_LITTER_LIMIT=4096
  node mock_services.mjs & MOCK_PID=$!
  trap 'kill "$MOCK_PID" 2>/dev/null || true' EXIT
  curl --retry 5 --retry-connrefused -fsS "$NEXUS_ADDY_URL/health" >/dev/null || exit 93
  start_host 4173 "$QA/d-transfers"
  run_suite transfers 300
  # many files, a password, a line that breaks, a phone nearby: more room than the 4 KB of the one before
  export NEXUS_TEST_LITTER_LIMIT=60000000 NEXUS_LINE_TEST="$QA/line-send.txt" NEXUS_OPEN_HTML="$REPO/share/open.html"
  start_host 4173 "$QA/d-send"
  run_suite send_more 420 1 fresh
  unset NEXUS_TEST_LITTER_LIMIT NEXUS_LINE_TEST NEXUS_OPEN_HTML
  start_host 4173 "$QA/d-humanizer"
  run_suite humanizer 240
  start_host 4173 "$QA/d-myai"
  run_suite myai 240
  start_host 4173 "$QA/d-imgworkshop"
  run_suite imgworkshop 600
  run_suite photo 600 1
  NEXT=""
fi

# Standalone, no NEXUS host or provider is needed.
export NEXUS_SHARE_HTML="$REPO/share/index.html"
run_suite share_page 120

# 1. converter + compressor
start_host 4173 "$QA/d-files"
run_suite files_real 600
run_suite odd 240 1
DATA="$QA/d-files" run_suite phone_photo 300 1
run_suite clip 400 1
run_suite together 120 1

run_suite order 300 1
DATA="$QA/d-files" run_suite unpack 420 1

# 2. pdf studio
start_host 4173 "$QA/d-pdf"
run_suite pdf_real 600
run_suite pdf_write 400 1
start_host 4173 "$QA/d-ocr"
run_suite ocr 600
# Stand-ins for the web and for OpenStreetMap: only a program built for tests listens to these two.
export NEXUS_WEB_TEST="127.0.0.1:4197" NEXUS_MAP_API="http://127.0.0.1:4196"
start_host 4173 "$QA/d-security"
run_suite security 600
start_host 4173 "$QA/d-table"
DATA="$QA/d-table" run_suite table 500 1 fresh
unset NEXUS_WEB_TEST NEXUS_MAP_API
start_host 4173 "$QA/d-widgets"
run_suite ai_widgets 300

# countdowns (a stand-in answers for TMDB) and the documents of the vault
if [ -z "$ONLY" ] || [[ " $ONLY " == *" count "* ]]; then
  export NEXUS_TMDB_API="http://127.0.0.1:4199/3" NEXUS_TMDB_IMAGES="http://127.0.0.1:4199/img"
  node mock_tmdb.mjs & TMDB_PID=$!
  start_host 4173 "$QA/d-count"
  run_suite count 500 1
  kill "$TMDB_PID" 2>/dev/null || true
fi
# Home (a stand-in answers for Open-Meteo)
export NEXUS_WEATHER_API="http://127.0.0.1:4198/v1"
if [ -z "$ONLY" ] || [[ " $ONLY " == *" widgets "* ]]; then node mock_weather.mjs & WEATHER_PID=$!; fi
run_suite tidy 200
start_host 4173 "$QA/d-home-widgets"
run_suite widgets 900 1 fresh
kill "${WEATHER_PID:-}" 2>/dev/null || true
start_host 4173 "$QA/d-walls"
run_suite walls 420 1 fresh
run_suite drops_real 300 1
run_suite hand 420 1
run_suite access 300 1
run_suite menu 90 1
run_suite drops 200 1
start_host 4173 "$QA/d-next"
run_suite next 500 1
run_suite deeds 400 1
start_host 4173 "$QA/d-documents"
export NEXUS_DATA_DIR="$QA/d-documents"
run_suite documents 400 1
# the same wallet as something one holds: kinds, turning cards, the lock, four hundred documents
run_suite wallet 1100 1
# the hatch of the vault, cards in the hand, pages that are leafed: every movement with a name, seen happening
run_suite moves_vault 240 1
unset NEXUS_DATA_DIR

# 3. qr studio
export NEXUS_WEB_TEST="127.0.0.1:4197"
start_host 4173 "$QA/d-qr"
run_suite qr_real 600
run_suite qr_more 420 1
run_suite calendars 300 1 fresh
unset NEXUS_WEB_TEST

# throwaway mail and public numbers: a code finds the person wherever they are (qa/mock_codes.mjs answers)
export NEXUS_MAIL_TEST="http://127.0.0.1:4191" NEXUS_SMS_TEST="http://127.0.0.1:4191"
start_host 4173 "$QA/d-codes"
run_suite codes 420 1 fresh
unset NEXUS_MAIL_TEST NEXUS_SMS_TEST

# 4. media downloader (page + batch against the fake site)
start_host 4173 "$QA/d-media"
run_suite media_real 900
run_suite media_extras 120

# 5. media engine api (fresh empty video folder)
start_host 4173 "$QA/d-mediaapi"
run_suite media_api 900 1

# 6. download manager
start_host 4173 "$QA/d-dl"
run_suite dl_real 900
# the files of a page, a line that goes and comes back (the test writes in the file whether it is there)
export NEXUS_WEB_TEST="127.0.0.1:4197" NEXUS_LINE_TEST="$QA/line.txt"
start_host 4173 "$QA/d-dl-more"
run_suite dl_more 400 1 fresh
unset NEXUS_WEB_TEST NEXUS_LINE_TEST

# NEXUS LIVE with a made-up provider: only a program built for tests may ask this computer for a channel
export NEXUS_LIVE_TEST="127.0.0.1:4195"
start_host 4173 "$QA/d-live"
run_suite live 420 1 fresh
unset NEXUS_LIVE_TEST

# NEXUS AI › Study, with a pretend teacher
start_host 4173 "$QA/d-study"
run_suite study 420 1

# settings, mail, numbers, live, ai; then the credits
start_host 4173 "$QA/d-pages"
run_suite pages 400 1
run_suite credits 200 1
run_suite credits_life 900 1
# every picture of the film, with a clock the test moves
run_suite credits_film 1800 1
run_suite living 2400 1  # 17 scenes since 1.0.0.67, each also opened and closed since 1.0.0.82: a slow computer of GitHub needed more than 25 minutes
run_suite analyzer 200 1
# the speed of a line that is known: only a program built for tests asks this computer instead of Cloudflare
export NEXUS_SPEED_API="http://127.0.0.1:4193"
start_host 4173 "$QA/d-computer"
run_suite computer 300 1 fresh
unset NEXUS_SPEED_API
start_host 4173 "$QA/d-pages"
run_suite quiet 300 1
run_suite island 200 1
run_suite phone 120 1

# the computer around NEXUS: files stand for what only Windows can say (keys, the clipboard, a game, the end of the day)
export AROUND="$QA/around" NEXUS_HOST_BIN="$BIN"
mkdir -p "$AROUND"
export NEXUS_POWER_TEST="$AROUND/power.txt" NEXUS_POWER_WAIT=9 NEXUS_POWER_TOUCH="$AROUND/touch.txt" NEXUS_CLIP_TEST="$AROUND/clip.txt" NEXUS_PLAY_TEST="$AROUND/play.txt" NEXUS_AROUND_TEST=1
start_host 4173 "$QA/d-around"
run_suite around 420 1 fresh
unset NEXUS_POWER_TEST NEXUS_POWER_WAIT NEXUS_POWER_TOUCH NEXUS_CLIP_TEST NEXUS_PLAY_TEST NEXUS_AROUND_TEST
# a whole copy of NEXUS and back, with programs of its own; then the smoothness test
start_host 4173 "$QA/d-smooth"
run_suite copies 420 1
run_suite smooth 420 1

# the parts of the pages that need the engine, photographed (ui.mjs does the others with the demo)
start_host 4173 "$QA/d-looks"
run_suite looks 900 1

# 2FA codes and the look into known leaks (a stand-in answers for Have I Been Pwned)
export NEXUS_LEAK_API="http://127.0.0.1:4194"
start_host 4173 "$QA/d-codes"
DATA="$QA/d-codes" run_suite vault_codes 300 1
unset NEXUS_LEAK_API
# Virus Total: a VirusTotal, a CIRCL and a Windows Defender that stand in for the real ones
export NEXUS_VT_API="http://127.0.0.1:4193/vt" NEXUS_CIRCL_API="http://127.0.0.1:4193/circl" NEXUS_DEFENDER_TEST="$QA/virus_defender.sh" NEXUS_VIRUS_TEST=1
start_host 4173 "$QA/d-virus"
DATA="$QA/d-virus" run_suite virus 420 1
unset NEXUS_VT_API NEXUS_CIRCL_API NEXUS_DEFENDER_TEST NEXUS_VIRUS_TEST
start_host 4173 "$QA/d-vaultfiles"
run_suite vault_files 300 1
# 7. private vault (own host on 4180, fresh data)
start_host 4180 "$QA/h2/d"
run_suite vault_real 900

# 8. pc analyzer and system cleaner (own host on 4186, made-up home)
if [ -z "$ONLY" ] || [[ " $ONLY " == *" clean_real "* ]] || [[ " $ONLY " == *" pc_real "* ]]; then
pkill -x nexus-host 2>/dev/null || true; sleep 1
rm -rf "$QA/h3/d"   # a log from an earlier run would be counted too
python3 mkhome.py "$QA/h3/home" || true
bash mkauto.sh || true
bash start3.sh > /tmp/start3.log 2>&1
export BASE="http://127.0.0.1:4186"
sleep 2
NEXT=""
run_suite pc_real 420
run_suite clean_real 900
fi

pkill -x nexus-host 2>/dev/null || true
pkill -f "slow.py" 2>/dev/null || true
pkill -f "http.server 8899" 2>/dev/null || true

echo "=== E2E SUMMARY ==="
cat "$SUMMARY"
[ "$FAIL_TOTAL" = 0 ] || cat /tmp/e2e-wrong.txt  # why, for who cannot open the page of the run
echo "E2E_FAIL_TOTAL=$FAIL_TOTAL"
exit "$(( FAIL_TOTAL > 0 ))"
