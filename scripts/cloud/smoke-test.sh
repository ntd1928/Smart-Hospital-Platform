#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Post-deployment smoke test. Passes when the API reports healthy PostgreSQL and Redis, the demo project
# exists (the bootstrap task has run) and the web app serves the SPA shell. Retries while tasks roll over.
#
# Usage: scripts/cloud/smoke-test.sh --app-url https://app.example.com/ --api-url https://api.example.com/
#        [--attempts 20] [--delay 15]
# The check_* functions run indirectly through run_check, which shellcheck reports as unreachable.
# shellcheck disable=SC2317
set -euo pipefail

app_url=""
api_url=""
attempts=20
delay=15

usage() {
  sed -n '7,8p' "$0" | sed 's/^# //'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app-url) app_url="${2:?--app-url needs a value}"; shift 2 ;;
    --api-url) api_url="${2:?--api-url needs a value}"; shift 2 ;;
    --attempts) attempts="${2:?--attempts needs a value}"; shift 2 ;;
    --delay) delay="${2:?--delay needs a value}"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -z "$app_url" || -z "$api_url" ]]; then
  usage >&2
  exit 2
fi
if ! [[ "$attempts" =~ ^[1-9][0-9]*$ && "$delay" =~ ^[0-9]+$ ]]; then
  echo "--attempts must be a positive integer and --delay a whole number of seconds" >&2
  exit 2
fi
app_url="${app_url%/}/"
api_url="${api_url%/}/"

fetch() {
  curl --fail --silent --show-error --max-time 10 --location "$1"
}

check_api_health() {
  local body
  body="$(fetch "${api_url}healthcheck?deep=1")" || return 1
  [[ "$body" == *'"ok":true'* && "$body" == *'"postgres":true'* && "$body" == *'"redis":true'* ]]
}

check_demo_project() {
  local body
  body="$(fetch "${api_url}config/public")" || return 1
  [[ "$body" == *'"projectId":"'* ]]
}

check_web_app() {
  local body
  body="$(fetch "$app_url")" || return 1
  [[ "$body" == *'id="root"'* ]]
}

run_check() {
  local name="$1" check="$2" attempt
  for ((attempt = 1; attempt <= attempts; attempt++)); do
    if "$check"; then
      echo "PASS $name"
      return 0
    fi
    if ((attempt < attempts)); then
      echo "  $name not ready (attempt $attempt/$attempts); retrying in ${delay}s"
      sleep "$delay"
    fi
  done
  echo "FAIL $name after $attempts attempts" >&2
  return 1
}

failed=0
run_check "API dependencies healthy (${api_url}healthcheck?deep=1)" check_api_health || failed=1
run_check "Demo project bootstrapped (${api_url}config/public)" check_demo_project || failed=1
run_check "Web app served (${app_url})" check_web_app || failed=1
exit "$failed"
