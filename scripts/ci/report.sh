#!/bin/bash
# report.sh <folder> <running|green|red>: puts the folder on the branch ci-reports, where
# ./nexus wait reads it with git alone. One folder for each branch, always the last result.
set -euo pipefail
FROM="$(cd "$1" && pwd)"; STATE="$2"; DIR="$(echo "$GITHUB_REF_NAME" | tr / -)"
echo "$GITHUB_SHA" > "$FROM/sha"; echo "$STATE" > "$FROM/state"
URL="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
for try in 1 2 3 4 5; do
  W="$(mktemp -d)"
  if ! git clone -q --depth 1 -b ci-reports "$URL" "$W" 2>/dev/null; then
    git init -q -b ci-reports "$W"; git -C "$W" remote add origin "$URL"
    echo "Results of the checks, written by GitHub and read by ./nexus wait. Nothing to change here." > "$W/README.md"
  fi
  # A newer push has already written: its result counts, not this one.
  if [ "$STATE" != running ] && [ -f "$W/$DIR/sha" ] && [ "$(cat "$W/$DIR/sha")" != "$GITHUB_SHA" ]; then echo "a newer push is already there"; exit 0; fi
  rm -rf "${W:?}/$DIR"; mkdir -p "$W/$DIR"; cp -r "$FROM/." "$W/$DIR/"
  git -C "$W" add -A
  git -C "$W" -c user.name=arena-ci -c user.email=ci@users.noreply.github.com commit -q -m "$DIR ${GITHUB_SHA:0:7} $STATE" || exit 0
  git -C "$W" push -q origin ci-reports && exit 0
  sleep $((try * 3))
done
echo "::warning::the report could not be written"
