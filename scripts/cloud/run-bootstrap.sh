#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Runs the one-off BootstrapTask of a deployed stack (database migrations + demo seed)
# and waits for its exit code. Safe to re-run: the seed only creates missing records.
#
# Usage: scripts/cloud/run-bootstrap.sh [--stack NAME] [--region REGION] [--timeout SECONDS] [--save-manifest PATH]
# Requires: AWS CLI v2 with credentials allowed to run ECS tasks and read the stack and its logs.
set -euo pipefail

stack_name="${STACK_NAME:-SmartHospitalStaging}"
region="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
timeout_seconds=1800
poll_seconds="${BOOTSTRAP_POLL_SECONDS:-15}"
manifest_path=""

usage() {
  cat <<'USAGE'
Usage: scripts/cloud/run-bootstrap.sh [options]

  --stack NAME           CloudFormation stack name (default: $STACK_NAME or SmartHospitalStaging)
  --region REGION        AWS region (default: $AWS_REGION / $AWS_DEFAULT_REGION / CLI profile)
  --timeout SECONDS      Give up waiting after this many seconds (default: 1800)
  --save-manifest PATH   Write the seed manifest (resource ids only) from the task log to PATH,
                         e.g. .runtime/demo.staging.json
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --stack) stack_name="${2:?--stack needs a value}"; shift 2 ;;
    --region) region="${2:?--region needs a value}"; shift 2 ;;
    --timeout) timeout_seconds="${2:?--timeout needs a value}"; shift 2 ;;
    --save-manifest) manifest_path="${2:?--save-manifest needs a value}"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! [[ "$timeout_seconds" =~ ^[0-9]+$ ]]; then
  echo "--timeout must be a whole number of seconds" >&2
  exit 2
fi
if ! command -v aws >/dev/null 2>&1; then
  echo "AWS CLI v2 is required" >&2
  exit 2
fi

aws_cli() {
  if [[ -n "$region" ]]; then
    aws --region "$region" "$@"
  else
    aws "$@"
  fi
}

stack_outputs="$(aws_cli cloudformation describe-stacks --stack-name "$stack_name" \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text)"

require_output() {
  local value
  value="$(awk -F '\t' -v key="$1" '$1 == key { print $2 }' <<<"$stack_outputs")"
  if [[ -z "$value" || "$value" == "None" ]]; then
    echo "Stack $stack_name has no output $1; deploy the current infra/aws stack first" >&2
    exit 1
  fi
  printf '%s' "$value"
}

cluster="$(require_output ClusterName)"
task_definition="$(require_output BootstrapTaskDefinitionArn)"
subnets="$(require_output BootstrapSubnetIds)"
security_group="$(require_output BootstrapSecurityGroupId)"
log_group="$(require_output BootstrapLogGroupName)"
demo_secret="$(require_output DemoPasswordSecretArn)"

echo "Starting bootstrap task in cluster $cluster (stack $stack_name)"
run_result="$(aws_cli ecs run-task \
  --cluster "$cluster" \
  --task-definition "$task_definition" \
  --launch-type FARGATE \
  --count 1 \
  --started-by smart-hospital-bootstrap \
  --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$security_group],assignPublicIp=DISABLED}" \
  --query '[tasks[0].taskArn, failures[0].reason]' --output text)"
read -r task_arn failure_reason <<<"$run_result"

if [[ -z "${task_arn:-}" || "$task_arn" == "None" ]]; then
  echo "ECS did not start the bootstrap task: ${failure_reason:-unknown reason}" >&2
  exit 1
fi
task_id="${task_arn##*/}"
log_stream="bootstrap/BootstrapContainer/$task_id"
echo "Task $task_id started; logs: $log_group / $log_stream"

deadline=$((SECONDS + timeout_seconds))
while true; do
  task_state="$(aws_cli ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].[lastStatus, stopCode, containers[0].exitCode, stoppedReason]' --output text)"
  IFS=$'\t' read -r last_status stop_code exit_code stopped_reason <<<"$task_state"
  if [[ "$last_status" == "STOPPED" ]]; then
    break
  fi
  if ((SECONDS >= deadline)); then
    echo "Timed out after ${timeout_seconds}s with task status $last_status." >&2
    echo "The task keeps running; check its logs before stopping it: $task_arn" >&2
    exit 1
  fi
  echo "  status: $last_status"
  sleep "$poll_seconds"
done

echo "Last log lines:"
aws_cli logs get-log-events --log-group-name "$log_group" --log-stream-name "$log_stream" \
  --limit 40 --query 'events[].[message]' --output text 2>/dev/null | sed 's/^/  | /' || true

if [[ "$exit_code" != "0" ]]; then
  echo "Bootstrap task failed: exit code ${exit_code}, stop code ${stop_code}, reason: ${stopped_reason}" >&2
  exit 1
fi

if [[ -n "$manifest_path" ]]; then
  manifest="$(aws_cli logs filter-log-events --log-group-name "$log_group" --log-stream-names "$log_stream" \
    --filter-pattern '"SEED_MANIFEST"' --query 'events[].[message]' --output text | tail -n 1)"
  if [[ "$manifest" != SEED_MANIFEST\ * ]]; then
    echo "Bootstrap succeeded but no SEED_MANIFEST line was found in the task log" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$manifest_path")"
  printf '%s\n' "${manifest#SEED_MANIFEST }" >"$manifest_path"
  echo "Seed manifest written to $manifest_path"
fi

cat <<DONE
Bootstrap completed (exit code 0).
Next steps:
  1. Set "desiredCount": 1 in infra/aws/cdk.config.json and run the CDK deploy again.
  2. Read the demo account password when needed:
     aws secretsmanager get-secret-value --secret-id $demo_secret --query SecretString --output text
DONE
