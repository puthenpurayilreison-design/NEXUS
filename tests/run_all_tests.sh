#!/usr/bin/env bash
set -euo pipefail

if [ -f /var/tmp/toolchain/env.sh ]; then
  source /var/tmp/toolchain/env.sh
fi

export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/playwright/browsers}"
export TMPDIR="${TMPDIR:-/var/tmp/tmp}"
export CARGO_BUILD_JOBS=1

echo "================================================================"
echo " [1/6] Checking Rust Formatting & Workspace Unit Tests"
echo "================================================================"
cd /home/user/NEXUS/application/backend
cargo fmt --check
cargo test -p nexus-core
cargo test -p nexus-host
cargo build --release -p nexus-host
if [ -f "${CARGO_TARGET_DIR:-target}/release/nexus-host" ] && [ "${CARGO_TARGET_DIR:-target}" != "target" ]; then
  mkdir -p /home/user/NEXUS/application/backend/target/release
  cp -f "${CARGO_TARGET_DIR}/release/nexus-host" /home/user/NEXUS/application/backend/target/release/nexus-host
fi

echo ""
echo "================================================================"
echo " [2/6] Verifying Frontend TypeScript & Production Bundle"
echo "================================================================"
cd /home/user/NEXUS/application/frontend
npm run build

echo ""
echo "================================================================"
echo " [3/6] Running Universal Theme Engine Unit Suite"
echo "================================================================"
node /home/user/NEXUS/tests/theme_engine_unit_suite.mjs

echo ""
echo "================================================================"
echo " [4/6] Running OmniBrain Deterministic Benchmark Suite"
echo "================================================================"
python3 /home/user/NEXUS/tests/omnibrain_benchmark_suite.py --mode omnibrain --out /var/tmp/omnibrain_verify.json

echo ""
echo "================================================================"
echo " [5/6] Running Playwright Chromium E2E, FFmpeg & Security Suite"
echo "================================================================"
python3 /home/user/NEXUS/tests/e2e_playwright_suite.py

echo ""
echo "================================================================"
echo " [6/6] Running Forensic Multi-Theme & Glassmorphism E2E Suite"
echo "================================================================"
python3 /home/user/NEXUS/tests/glassmorphism_forensic_e2e_suite.py
