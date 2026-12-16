#!/bin/bash
# Runs a Windows program in Wine with a clean environment.
exec env -i HOME=/home/claude/qa/wine PATH=/usr/bin:/bin WINEPREFIX=/home/claude/qa/wine/prefix LANG=C.UTF-8 WINEDEBUG=-all ${WENV:-} ${WINE64:-/usr/lib/wine/wine64} "$@"
