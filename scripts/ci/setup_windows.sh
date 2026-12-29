#!/bin/bash
# setup_windows.sh [<new Setup.exe> <the NEXUS.exe in it>]: what a person does, on a real Windows (Git Bash). The NEXUS of before, from the
# Releases page, is put in and opened; the new Setup goes over it while it is open; then it is taken away, open again.
# Without a Setup one is made here in a moment, with the program of before and a mark at its end: that tries the Setup, not the program.
set -uo pipefail
cd "$(dirname "$0")/../.."; IN="/c/Program Files/NEXUS"; WORK="$(mktemp -d)"
no() { echo "panicked at: $1"; ls -la "$IN" 2>&1; tasklist //NH //FI "IMAGENAME eq NEXUS.exe"; exit 1; }
many() { tasklist //NH //FI "IMAGENAME eq NEXUS.exe" | grep -c NEXUS.exe; }
opens() { "$IN/NEXUS.exe" > /dev/null 2>&1 & for _ in $(seq 60); do curl -s http://127.0.0.1:4173/api/health && [ "$(many)" = 1 ] && { echo; return; }; sleep 1; done; no "NEXUS does not open after $1"; }

gh release download -p 'NEXUS-Setup-*.exe' -D "$WORK/old" || no "the Setup of before is not on the Releases page"
"$WORK"/old/*.exe //S || no "the Setup of before stopped with $?"
[ -f "$IN/NEXUS.exe" ] || no "nothing was put in"
opens "the Setup of before"
if [ $# -ge 2 ]; then cp "$1" "$WORK/new.exe"; EXE="$2"; else
  T="$WORK/tree"; P="$T/pack/NEXUS-Portable"; EXE="$P/NEXUS.exe"; mkdir -p "$T/scripts" "$T/installers" "$T/application" "$P"
  cp "$IN/NEXUS.exe" "$EXE"; printf 'a newer one' >> "$EXE"; cp -r application/assets "$T/application/"; cp scripts/nexus_setup.nsi "$T/scripts/"
  cp application/assets/icon.ico "$P/"; cp LICENSE "$P/LICENSE.txt"; cp scripts/first-run/README-FIRST-RUN-windows.txt "$P/README-FIRST-RUN.txt"
  MAKE="/c/Program Files (x86)/NSIS/makensis.exe"; [ -f "$MAKE" ] || choco install nsis -y --no-progress > /dev/null
  (cd "$T/scripts" && MSYS_NO_PATHCONV=1 "$MAKE" -V2 "-XSetCompressor /FINAL zlib" nexus_setup.nsi) || no "the Setup cannot be made" # quick instead of small
  mv "$T"/installers/NEXUS-Setup-*.exe "$WORK/new.exe" || no "the Setup cannot be made"
fi

S=$SECONDS; "$WORK/new.exe" //S || no "the Setup stopped with $? over an open NEXUS"
echo "::notice title=setup::over an open NEXUS in $((SECONDS - S)) seconds"
cmp "$IN/NEXUS.exe" "$EXE" || no "the old NEXUS is still there"
[ "$(many)" = 0 ] || no "the old NEXUS is still open"
opens "the update"
S=$SECONDS; "$IN/Uninstall.exe" //S; for _ in $(seq 60); do [ -e "$IN" ] || break; sleep 1; done
[ ! -e "$IN" ] || no "something of NEXUS was left"
[ "$(many)" = 0 ] || no "NEXUS is open and its file is gone"
echo "::notice title=setup::taken away while it was open in $((SECONDS - S)) seconds"
