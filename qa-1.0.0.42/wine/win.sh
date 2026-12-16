#!/bin/bash
# win.sh <port> [args...] : starts the Windows program with its window on a made-up screen.
cd /home/claude/qa/wine
if [ ! -f xvfb.pid ] || ! kill -0 "$(cat xvfb.pid)" 2>/dev/null; then
  setsid nohup Xvfb :77 -screen 0 1600x1000x24 > xvfb.log 2>&1 &
  echo $! > xvfb.pid
  sleep 1.5
fi
port=$1
shift
export WENV="DISPLAY=:77 NEXUS_PORT=$port NEXUS_SKIP_AUTO_YTDLP=1 NEXUS_DATA_DIR=Z:/home/claude/qa/wine/data2"
setsid nohup ./run.sh app/NEXUS.exe "$@" > window.log 2>&1 &
echo $! > win.pid
for i in $(seq 1 80); do
  curl -s --noproxy '*' "http://127.0.0.1:$port/api/health" && break
  sleep 0.5
done
echo
head -5 window.log
