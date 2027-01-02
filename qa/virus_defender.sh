#!/bin/bash
# Stands in for MpCmdRun.exe: a file with DEFENDERFIND in it is a find, everything else is clean.
for a in "$@"; do AT="$a"; done
HIT="$(timeout 8 grep -rlE --exclude-dir=proc 'DEFENDERFIND' "$AT" 2>/dev/null | grep -vE '\.(sh|mjs|log|js)$' | head -5)"
echo "Scan starting..."; echo "Scan finished."
GUESS="$(timeout 8 grep -rlE 'DEFENDERGUESS' "$AT" 2>/dev/null | grep -vE '\.(sh|mjs|log|js)$' | head -5)"
[ -n "$HIT$GUESS" ] && [ -z "$HIT" ] && { echo "Threat                  : Trojan:Win32/Wacatac.B!ml"; while read -r f; do echo "    file                : $f"; done <<< "$GUESS"; exit 2; }
[ -n "$HIT" ] || { echo "Scanning $AT found no threats."; exit 0; }
echo "Threat                  : Trojan:Win32/Trial"; echo "Resources               : 1 total"
while read -r f; do echo "    file                : $f"; done <<< "$HIT"
exit 2
