#!/bin/bash
# Copies qa/ to .run/qa with the paths of this machine, and prints where it is.
# The tests always run from the copy, so qa/ stays clean.
set -eu
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
TO="$REPO/.run/qa"
mkdir -p "$TO"
cp -r "$REPO/qa/." "$TO/"
cd "$TO"
NM="$REPO/application/frontend/node_modules/"
sed -i "s#/home/claude/nexus#$REPO#g; s#/home/claude/qa#$TO#g; s#/home/claude/target#${CARGO_TARGET_DIR:-$REPO/application/backend/target}#g; s#/opt/npm-tools/node_modules/#$NM#g" ./*.mjs ./*.sh ./*.py ./wine/*.sh
echo "$TO"
