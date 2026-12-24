#!/bin/bash
# wine_shutdown.sh <wine-qa-dir> <path-to-nexus-exe>
# Runs the README 1.0.0.42 point-1 protocol (window close / restart / tray /
# folder dialog) under Wine + Xvfb and prints a PASS/FAIL line per check.
# Exit code 0 = every check passed. Logs go to stdout.
set -u
QA="$(cd "$1" && pwd)"; EXE="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"

# Locate the real wine64 binary (run.sh defaults to /usr/lib/wine/wine64, which
# does not exist on GitHub's Ubuntu images) and export it for run.sh.
W64="$(command -v wine64 2>/dev/null || true)"
if [ -z "$W64" ]; then
  for p in /usr/lib/wine/wine64 /usr/lib/x86_64-linux-gnu/wine/wine64 /usr/lib/*/wine/wine64; do
    if [ -x "$p" ]; then W64="$p"; break; fi
  done
fi
if [ -z "$W64" ] || [ ! -x "$W64" ]; then
  echo "FAIL: wine64 binary not found on this system"
  command -v wine wine64 wineboot 2>/dev/null || true
  ls /usr/lib/wine/ 2>/dev/null || true
  exit 93
fi
export WINE64="$W64"
echo "wine64: $W64"

cd "$QA/wine" || exit 90
export LANG=C.UTF-8 LC_ALL=C.UTF-8

mkdir -p app data data2
cp -f "$EXE" app/NEXUS.exe || exit 91
x86_64-w64-mingw32-gcc -shared -o app/WebView2Loader.dll dummy.c || exit 92
x86_64-w64-mingw32-gcc -O1 -o app/poke.exe poke.c -luser32 || exit 93

# Fresh Xvfb + a fresh wineserver (the run.sh env -i keeps Wine hermetic).
pkill -f "Xvfb :77" 2>/dev/null || true
rm -f xvfb.pid win.pid host.pid
setsid nohup Xvfb :77 -screen 0 1600x1000x24 > xvfb.log 2>&1 &
echo $! > xvfb.pid
sleep 2
DISPLAY=:77 WINEPREFIX="$PWD/prefix" wineserver64 -k 2>/dev/null || wineserver -k 2>/dev/null || true

FAILS=0; ADVISORY=0
check() { # check <name> <0/1> [detail]
  if [ "$2" = "0" ]; then echo "PASS: $1${3:+ — $3}"; else echo "FAIL: $1${3:+ — $3}"; FAILS=$((FAILS+1)); fi
}
alive() { pgrep -f "app/NEXUS.exe" >/dev/null 2>&1 || pgrep -f "NEXUS.exe" >/dev/null 2>&1; }

echo "=== 0. start with a window (win.sh 4192) ==="
./win.sh 4192 || { check "window starts" 1 "win.sh failed"; exit 1; }
STATE=$(timeout 30 ./poke.sh state 2>&1) || true
echo "state: $STATE"
echo "$STATE" | grep -q "visible 1" && check "window visible after start" 0 "$STATE" || check "window visible after start" 1 "$STATE"

echo "=== 1. close with no work: gone by +10s (README point 1) ==="
timeout 30 ./poke.sh close || true
sleep 2
P2=$(pgrep -af "NEXUS.exe" || true)
echo "+2s processes: ${P2:-none}"
sleep 8
if alive; then
  P10=$(pgrep -af "NEXUS.exe" || true)
  echo "+10s processes: $P10"
  check "process exits within 10s after WM_CLOSE (no work)" 1 "still alive at +10s: $P10"
else
  check "process exits within 10s after WM_CLOSE (no work)" 0 "gone by +10s (was: ${P2:-none} at +2s)"
fi
# Make sure nothing lingers for the next test.
pkill -f "app/NEXUS.exe" 2>/dev/null || true
DISPLAY=:77 WINEPREFIX="$PWD/prefix" wineserver64 -k 2>/dev/null || wineserver -k 2>/dev/null || true
sleep 2

echo "=== 2. restart restores a maximised window ==="
./win.sh 4192 >/dev/null 2>&1 || { check "restart after close" 1; exit 1; }
timeout 30 ./poke.sh max >/dev/null 2>&1 || true
sleep 1
timeout 30 ./poke.sh close >/dev/null 2>&1 || true
sleep 3
./win.sh 4192 >/dev/null 2>&1 || { check "restart after maximise+close" 1; }
sleep 3
STATE=$(timeout 30 ./poke.sh state 2>&1) || true
echo "state after restart: $STATE"
echo "$STATE" | grep -q "maximised 1" && check "maximised state restored on restart" 0 "$STATE" || check "maximised state restored on restart" 1 "$STATE"

echo "=== 3. minimise_to_tray keeps the process and the tray brings it back ==="
python3 "$QA/rpc.py" 4192 settings_get > /tmp/st.json 2>/dev/null
python3 - "$QA" <<'PY' > /tmp/tray.json 2>/dev/null || true
import json,sys,urllib.request
qa=sys.argv[1]
def rpc(cmd,args={}):
    r=urllib.request.Request("http://127.0.0.1:4192/api/rpc",data=json.dumps({"cmd":cmd,"args":args}).encode(),headers={"content-type":"application/json"})
    return json.load(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r,timeout=30))
s=rpc("settings_get")["data"]; s["minimize_to_tray"]=True
print(json.dumps(rpc("settings_save",s)))
PY
grep -q '"minimize_to_tray": *true\|"minimize_to_tray":true' /tmp/tray.json && check "settings_save minimize_to_tray=true" 0 || check "settings_save minimize_to_tray=true" 1 "$(cat /tmp/tray.json 2>/dev/null | head -c 300)"
timeout 30 ./poke.sh close >/dev/null 2>&1 || true
sleep 3
alive && check "process alive while hidden in tray" 0 || check "process alive while hidden in tray" 1
timeout 30 ./poke.sh icon >/dev/null 2>&1 || true
sleep 2
STATE=$(timeout 30 ./poke.sh state 2>&1 || true)
echo "state after tray icon: $STATE"
echo "$STATE" | grep -q "visible 1" && check "tray icon brings the window back" 0 "$STATE" || check "tray icon brings the window back" 1 "$STATE"
timeout 30 ./poke.sh close >/dev/null 2>&1 || true
sleep 2
timeout 30 ./poke.sh reveal >/dev/null 2>&1 || true
sleep 2
STATE=$(timeout 30 ./poke.sh state 2>&1 || true)
echo "state after reveal: $STATE"
echo "$STATE" | grep -q "visible 1" && check "WM_APP_REVEAL brings the window back" 0 "$STATE" || check "WM_APP_REVEAL brings the window back" 1 "$STATE"
# back to normal
python3 - "$QA" <<'PY' >/dev/null 2>&1 || true
import json,sys,urllib.request
def rpc(cmd,args={}):
    r=urllib.request.Request("http://127.0.0.1:4192/api/rpc",data=json.dumps({"cmd":cmd,"args":args}).encode(),headers={"content-type":"application/json"})
    return json.load(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(r,timeout=30))
s=rpc("settings_get")["data"]; s["minimize_to_tray"]=False
rpc("settings_save",s)
PY
timeout 30 ./poke.sh close >/dev/null 2>&1 || true
sleep 3
alive && { sleep 5; alive; } && check "process exits after tray disabled" 1 "still alive" || check "process exits after tray disabled" 0

echo "=== 4. folder dialog answers ok / no (advisory: Wine dialog behaviour) ==="
advise() { if [ "$2" = "0" ]; then echo "ADVISORY-PASS: $1${3:+ — $3}"; else echo "ADVISORY-FAIL: $1${3:+ — $3}"; ADVISORY=$((ADVISORY+1)); fi; }
pkill -f "app/NEXUS.exe" 2>/dev/null || true
DISPLAY=:77 WINEPREFIX="$PWD/prefix" wineserver64 -k 2>/dev/null || wineserver -k 2>/dev/null || true
sleep 1
./win.sh 4192 >/dev/null 2>&1 || { check "restart for dialog test" 1; }
( timeout 60 python3 "$QA/rpc.py" 4192 window_pick_folder '{"title":"Choose","start":"C:\\windows"}' > /tmp/folder_ok.json 2>&1 ) &
BGPID=$!
sleep 4
timeout 30 ./poke.sh dialog ok >/dev/null 2>&1 || true
wait $BGPID
echo "folder ok -> $(cat /tmp/folder_ok.json 2>/dev/null | head -c 400)"
grep -q '"path"' /tmp/folder_ok.json && advise "window_pick_folder returns a path on OK" 0 "$(head -c 300 /tmp/folder_ok.json)" || advise "window_pick_folder returns a path on OK" 1 "$(head -c 300 /tmp/folder_ok.json)"
( timeout 60 python3 "$QA/rpc.py" 4192 window_pick_folder '{"title":"Choose","start":"C:\\windows"}' > /tmp/folder_no.json 2>&1 ) &
BGPID=$!
sleep 4
timeout 30 ./poke.sh dialog no >/dev/null 2>&1 || true
wait $BGPID
echo "folder no -> $(cat /tmp/folder_no.json 2>/dev/null | head -c 400)"
grep -q 'null' /tmp/folder_no.json && advise "window_pick_folder returns null on Cancel" 0 || advise "window_pick_folder returns null on Cancel" 1 "$(head -c 300 /tmp/folder_no.json)"

echo "=== app_info version ==="
python3 "$QA/rpc.py" 4192 app_info 2>&1 | head -c 400; echo
V="1.0.0.$(grep -m1 "^version" "$QA/../../application/backend/Cargo.toml" | grep -oE "[0-9]+" | tail -1)" # as people say it (nexus_core::VERSION)
python3 "$QA/rpc.py" 4192 app_info 2>/dev/null | grep -qE "\"${V//./\\.}\"" && check "app_info reports $V" 0 || check "app_info reports $V" 1

echo "=== cleanup ==="
pkill -f "app/NEXUS.exe" 2>/dev/null || true
pkill -f "Xvfb :77" 2>/dev/null || true
DISPLAY=:77 WINEPREFIX="$PWD/prefix" wineserver64 -k 2>/dev/null || wineserver -k 2>/dev/null || true

echo "WINE_PROTOCOL_FAILS=$FAILS WINE_PROTOCOL_ADVISORY=$ADVISORY"
exit $(( FAILS > 0 ))
