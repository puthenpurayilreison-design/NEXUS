#!/bin/bash
# setup_windows.sh <NEXUS.exe>: makes the Setup with this program inside and uses it, on a real Windows (Git Bash): put in, put over a
# NEXUS that is open, taken away while it is open. Quick instead of small: the Setup made here is not the one that is given out.
set -uo pipefail
EXE="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"; cd "$(dirname "$0")/../.."
V=$(sed -n 's/^version = "\(.*\)"/\1/p' application/backend/Cargo.toml | head -1); IN="/c/Program Files/NEXUS"; PACK=pack/NEXUS-Portable
no() { echo "panicked at: $1"; ls -la "$IN" 2>/dev/null; exit 1; }
many() { tasklist //NH //FI "IMAGENAME eq NEXUS.exe" | grep -c NEXUS.exe; }
MAKE="/c/Program Files (x86)/NSIS/makensis.exe"; [ -f "$MAKE" ] || choco install nsis -y --no-progress > /dev/null
[ -f "$MAKE" ] || no "NSIS is not on this computer"
make() { (cd scripts && MSYS_NO_PATHCONV=1 "$MAKE" -V2 "-XSetCompressor /FINAL zlib" nexus_setup.nsi) || no "the Setup cannot be made"; mv -f "installers/NEXUS-Setup-$V.exe" "$1"; }
open() { "$IN/NEXUS.exe" > /dev/null 2>&1 & for _ in $(seq 60); do curl -s http://127.0.0.1:4173/api/health > /dev/null && [ "$(many)" = 1 ] && return; sleep 1; done; no "NEXUS does not open after $1"; }

mkdir -p "$PACK" installers; cp "$EXE" "$PACK/NEXUS.exe"; cp application/assets/icon.ico "$PACK/"; cp LICENSE "$PACK/LICENSE.txt"; cp scripts/first-run/README-FIRST-RUN-windows.txt "$PACK/README-FIRST-RUN.txt"
make one.exe; printf 'the second one' >> "$PACK/NEXUS.exe"; make two.exe
./one.exe //S || no "the Setup stopped"
[ -f "$IN/NEXUS.exe" ] || no "nothing was put in"
open "it was put in"
T=$SECONDS; ./two.exe //S || no "the Setup stopped over an open NEXUS"; echo "::notice title=setup::over an open NEXUS in $((SECONDS - T)) seconds"
[ "$(tail -c 14 "$IN/NEXUS.exe")" = 'the second one' ] || no "the old NEXUS is still there"
[ "$(many)" = 0 ] || no "the old NEXUS is still open"
open "the update"
T=$SECONDS; "$IN/Uninstall.exe" //S; for _ in $(seq 60); do [ -e "$IN" ] || break; sleep 1; done
[ ! -e "$IN" ] || no "something of NEXUS was left"
[ "$(many)" = 0 ] || no "NEXUS is open and its file is gone"
echo "::notice title=setup::taken away while it was open in $((SECONDS - T)) seconds"
