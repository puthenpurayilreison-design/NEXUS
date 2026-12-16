#!/bin/bash
# host.sh <port> : starts the Windows program in Wine without a window.
cd /home/claude/qa/wine
export WENV="NEXUS_HEADLESS=1 NEXUS_PORT=$1 NEXUS_SKIP_AUTO_YTDLP=1 NEXUS_DATA_DIR=Z:/home/claude/qa/wine/data"
setsid nohup ./run.sh app/NEXUS.exe > headless.log 2>&1 &
echo $! > host.pid
for i in $(seq 1 80); do
  curl -s --noproxy '*' "http://127.0.0.1:$1/api/health" && break
  sleep 0.5
done
echo
head -5 headless.log
