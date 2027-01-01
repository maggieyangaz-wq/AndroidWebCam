#!/usr/bin/env bash
# Complete verification of a release candidate. Run it on the commit of a draft release;
# publish the draft only if it ends with "ALL CHECKS PASSED". Steps:
#   0. version convention (VERSION raised for APK changes, CHANGELOG.md entry; docs/development.md
#      "版本号规范"), and README.md's "当前版本" line matches VERSION
#   1. unit tests (core + app) and Android Lint
#   2. browser end-to-end test of the viewer page, and the cloud relay (tools/run-relay-tests.sh)
#   3. Android 11 and Android 17 emulators (the systems of the two phones in use): functional
#      end-to-end test and upgrade-install tests on each
# Without KVM: EMULATOR_ACCEL=off tools/verify-release.sh
# DEVICE_APIS says which emulators (default "30 37"); test-release.yml runs Android 17 in a job of its own.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Version"
git fetch -q --tags origin 2> /dev/null || true
tools/release-version.sh
version=$(tr -d '[:space:]' < VERSION)
grep -qxF "当前版本：v${version}（[更新说明](CHANGELOG.md)）" README.md \
  || { echo "FAILED: README.md must say 当前版本：v${version} (releases change only that line in README)"; exit 1; }

echo "== Unit tests and Android Lint"
./gradlew -q --console=plain :core:test :app:testReleaseUnitTest :app:lintRelease

echo "== Browser end-to-end test"
bash tools/run-browser-tests.sh

echo "== Cloud relay (local Workers runtime)"
bash tools/run-relay-tests.sh

echo "== Android emulator tests (API ${DEVICE_APIS:-30 37})"
for api in ${DEVICE_APIS:-30 37}; do API_LEVEL=$api bash tools/run-device-tests.sh; done

echo "ALL CHECKS PASSED"
