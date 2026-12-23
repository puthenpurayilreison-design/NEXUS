#!/usr/bin/env bash
# Installs packages on GitHub's computers: bash scripts/ci/apt.sh name name…
# A mirror that stops answering once held a release for three quarters of an hour. Here a try that takes
# more than six minutes is ended, and there are three of them.
set -uo pipefail
for n in 1 2 3; do
  sudo timeout -k 10 120 apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 update -q >/dev/null 2>&1
  if sudo DEBIAN_FRONTEND=noninteractive timeout -k 20 360 apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 -o DPkg::Lock::Timeout=60 install -yq --no-install-recommends "$@" > /tmp/apt.log 2>&1; then
    echo "installed: $*"; exit 0
  fi
  echo "::warning title=apt::try $n did not work"; tail -5 /tmp/apt.log
  sudo dpkg --configure -a >/dev/null 2>&1; sleep $((n * 10))
done
exit 1
