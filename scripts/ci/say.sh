#!/bin/bash
# say.sh <name> <command…>: runs it, and when it fails writes what is wrong also as a note of the run. The log of a run cannot be read from
# every computer; the notes can (gh api repos/…/check-runs/<job>/annotations).
log="${RUNNER_TEMP:-/tmp}/$1.log"; shift
set -o pipefail
"$@" 2>&1 | tee "$log" && exit 0
{ grep -A14 '^error\|panicked at\|^failures:' "$log" || tail -40 "$log"; } | head -90 | cut -c1-240 \
  | tr -d '\r' | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}' | sed 's/^/::error::/'
echo; exit 1
