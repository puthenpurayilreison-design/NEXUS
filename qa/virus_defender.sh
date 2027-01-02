#!/bin/bash
# Stands in for MpCmdRun.exe: a file with DEFENDERFIND in it is a find, one with DEFENDERGUESS only a guess ("!ml"), everything else is clean.
for a in "$@"; do AT="$a"; done
ALL="$(timeout 5 grep -aroE --exclude-dir=proc 'DEFENDER(FIND|GUESS)' "$AT" /dev/null 2>/dev/null | grep -vE '\.(sh|mjs|log|js):' | sort -u | head -5)"
echo "Scan starting..."; echo "Scan finished."
[ -n "$ALL" ] || { echo "Scanning $AT found no threats."; exit 0; }
while IFS= read -r l; do
  case "$l" in *FIND) echo "Threat                  : Trojan:Win32/Trial" ;; *) echo "Threat                  : Trojan:Win32/Wacatac.B!ml" ;; esac
  echo "Resources               : 1 total"; echo "    file                : ${l%:*}"
done <<< "$ALL"
exit 2
