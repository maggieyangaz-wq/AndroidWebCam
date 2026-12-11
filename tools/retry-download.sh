#!/usr/bin/env bash
# Runs a command that downloads things (Gradle, Maven, the Android SDK, npm, Playwright) and runs it
# again if it failed because of the network: a busy server (HTTP 429 or 5xx), a reset or a timeout.
# Waits 30, 60, 120 and 240 s between the up to 5 tries. Any other failure (a compile error, a
# failing test) ends it at once with that command's exit code, so real problems are never retried.
# Usage: tools/retry-download.sh <command> [args...]
set -uo pipefail

tries="${RETRY_TRIES:-5}"
wait_s="${RETRY_FIRST_WAIT:-30}"
network='Could not (GET|HEAD|download|resolve)|status code:? (429|5[0-9][0-9])|response code: (429|5[0-9][0-9])|Too Many Requests|Connection (reset|refused|timed out)|Read timed out|[Cc]onnect timed out|Remote host terminated|Premature EOF|Failed to download|unexpected end of stream|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|Temporary failure'
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

for attempt in $(seq 1 "$tries"); do
  "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" -eq 0 ] && exit 0
  if ! grep -Eq "$network" "$log"; then exit "$status"; fi
  if [ "$attempt" -lt "$tries" ]; then
    echo "retry-download: a download failed (try $attempt of $tries); trying again in ${wait_s} s" >&2
    sleep "$wait_s"
    wait_s=$((wait_s * 2))
  fi
done
echo "retry-download: downloads still failing after $tries tries" >&2
exit "$status"
