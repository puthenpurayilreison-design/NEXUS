#!/bin/bash
cd /home/claude/qa/wine
export WENV="DISPLAY=:77"
exec timeout 30 ./run.sh app/poke.exe "$@"
