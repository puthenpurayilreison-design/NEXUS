#!/bin/bash
# start.sh <port> <datadir> [webdir]  -> prints pid
export NEXUS_PORT=$1 NEXUS_DATA_DIR=$2 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost NEXUS_SKIP_AUTO_YTDLP=1
[ -n "$3" ] && export NEXUS_WEB_DIR=$3
mkdir -p "$2"
setsid nohup ${BIN:-/home/claude/target/debug/nexus-host} > "$2/../host-$1.log" 2>&1 &
echo $! > "/home/claude/qa/host-$1.pid"
for i in $(seq 1 60); do curl -s --noproxy '*' "http://127.0.0.1:$1/api/health" >/dev/null && break; sleep 0.25; done
cat "/home/claude/qa/host-$1.pid"
