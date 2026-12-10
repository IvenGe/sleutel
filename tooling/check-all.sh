#!/bin/bash
# Runs every check of a tree and prints one summary line per suite.   bash check-all.sh <tree> [ui]
# NO_INSTALL=1 leaves out test/install (agents never run install.sh; the main session runs it).
# With "ui" also the whole browser set (slow). Logs in <tree>/../check-logs/<name>-*.log
S=/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad
T=${1:?tree}; N=$(basename "$T"); L=$S/check-logs/$N; mkdir -p $L; cd "$T" || exit 2
sum() { local name=$1 log=$2; local p=$(grep -E '^# pass' $log | awk '{s+=$3} END{print s+0}'); local f=$(grep -E '^# fail' $log | awk '{s+=$3} END{print s+0}');
  local sk=$(grep -E '^# skipped' $log | awk '{s+=$3} END{print s+0}'); local td=$(grep -E '^# todo' $log | awk '{s+=$3} END{print s+0}'); echo "$name: pass $p fail $f skipped $sk todo $td"; }
$S/tools/node_modules/.bin/eslint -c $S/split/eslint.config.js web/app > $L/lint.log 2>&1; echo "lint: $(grep -Eo '[0-9]+ problems? \([0-9]+ errors?, [0-9]+ warnings?\)' $L/lint.log | tail -1 || echo clean) exit $?"
node --test test/arch.test.js > $L/arch.log 2>&1; sum arch $L/arch.log
node --test test/unit/*.test.js > $L/unit.log 2>&1; sum unit $L/unit.log
node --test api/test/*.test.js api/test/unit/*.test.js > $L/api.log 2>&1; sum api $L/api.log
node --test runner/test/spec.test.js runner/test/egress.test.js $(ls runner/test/unit/*.test.js 2>/dev/null) > $L/runner.log 2>&1; sum runner $L/runner.log
if [ -z "$NO_INSTALL" ] && ls test/install/*.test.js >/dev/null 2>&1; then node --test test/install/*.test.js > $L/install.log 2>&1; sum install $L/install.log; fi
if [ "$2" = ui ]; then SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=${UI_CONC:-3} test/ui/*.test.js > $L/ui.log 2>&1; sum ui $L/ui.log;
  grep -E '^not ok' $L/ui.log | head -20; fi
