#!/usr/bin/env bash
# Shared helpers for the AWS setup scripts. Source this file; do not run it.
#
# There is ONE environment only: prod. (No dev or staging in AWS.)
#
# VARIABLE NAMES are exactly the ones used in the step-by-step CLI instructions:
#   AWS_REGION  AWS_DEFAULT_REGION  ACCOUNT_ID  PREFIX  ENV  BUCKET  LOGS_BUCKET  KEY_ID  KEY_ARN
#
# SAFETY: every script is a DRY RUN unless APPLY=1 (in config.env or in the shell).
# A dry run only prints the commands. It never changes AWS.
# These scripts never touch account-level settings (for example account-wide
# Block Public Access), because other VOH apps share this AWS account.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
cd "$ROOT"   # all file:// paths are relative to this folder (works in Git Bash and WSL)

# Git Bash on Windows may not see the AWS CLI right after it is installed. Add its default folder.
if ! command -v aws >/dev/null 2>&1 && [ -x "/c/Program Files/Amazon/AWSCLIV2/aws.exe" ]; then
  PATH="$PATH:/c/Program Files/Amazon/AWSCLIV2"
fi

# config.env gives DEFAULTS. A value you type on the command line always wins, for example
#   APPLY=1 bash scripts/10-kms.sh      (config.env says APPLY=0, but you asked for 1)
if [ -f "$ROOT/config.env" ]; then
  while IFS='=' read -r _k _v || [ -n "$_k" ]; do
    _k="$(printf '%s' "$_k" | tr -d ' \r')"
    case "$_k" in '' | \#*) continue ;; esac
    _v="$(printf '%s' "$_v" | tr -d '\r')"
    _v="${_v%\"}"; _v="${_v#\"}"
    # export only when the variable is not already set in the environment
    if [ -z "${!_k+x}" ]; then export "$_k=$_v"; fi
  done < "$ROOT/config.env"
  unset _k _v
fi

# ── Step 0 of the CLI instructions ───────────────────────────────────────────
# An EMPTY AWS_PROFILE (the default in config.env, and normal in AWS CloudShell) must not reach the
# AWS CLI: it would look for a profile with an empty name and fail.
if [ -z "${AWS_PROFILE:-}" ]; then unset AWS_PROFILE; fi

: "${AWS_REGION:=ap-south-1}"
: "${PREFIX:=voh-global-storage}"
: "${ENV:=prod}"
: "${APPLY:=0}"
export AWS_REGION AWS_DEFAULT_REGION="$AWS_REGION"
if [ -n "${AWS_PROFILE:-}" ]; then export AWS_PROFILE; fi

if [ "$ENV" != "prod" ]; then
  echo "ERROR: ENV must be 'prod'. This project has no dev or staging environment in AWS (got '$ENV')." >&2
  exit 1
fi

if [ -z "${ACCOUNT_ID:-}" ]; then
  if command -v aws >/dev/null 2>&1; then
    ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
  else
    echo "ERROR: AWS CLI not found and ACCOUNT_ID is not set." >&2
    exit 1
  fi
fi

BUCKET="$PREFIX-$ENV-$ACCOUNT_ID"
LOGS_BUCKET="$PREFIX-logs-$ACCOUNT_ID"

# KEY_ARN: the real one when the key exists, a placeholder in a dry run.
KEY_ARN="arn:aws:kms:$AWS_REGION:$ACCOUNT_ID:key/DRY-RUN-KEY-ID"
if command -v aws >/dev/null 2>&1; then
  found="$(aws kms describe-key --key-id "alias/$PREFIX" --query KeyMetadata.Arn --output text 2>/dev/null || true)"
  if [ -n "$found" ] && [ "$found" != "None" ]; then KEY_ARN="$found"; fi
fi

mkdir -p "$ROOT/.rendered"

# render <template-file> <output-name>   (output goes to .rendered/<output-name>)
render() {
  sed -e "s#__ACCOUNT_ID__#${ACCOUNT_ID}#g" \
      -e "s#__PREFIX__#${PREFIX}#g" \
      -e "s#__LOGS_BUCKET__#${LOGS_BUCKET}#g" \
      -e "s#__BUCKET__#${BUCKET}#g" \
      -e "s#__KEY_ARN__#${KEY_ARN}#g" \
      -e "s#__BUDGET_USD__#${BUDGET_USD:-100}#g" \
      -e "s#__BUDGET_EMAIL__#${BUDGET_EMAIL:-}#g" \
      "$1" > "$ROOT/.rendered/$2"
}

# run <command...>  : prints the command; runs it only when APPLY=1
run() {
  if [ "$APPLY" = "1" ]; then
    echo "+ $*"
    "$@"
  else
    echo "[dry-run] $*"
  fi
}

# run_idem <command...> : like run, but "already exists" counts as success (safe to repeat)
run_idem() {
  if [ "$APPLY" != "1" ]; then echo "[dry-run] $*"; return 0; fi
  echo "+ $*"
  local out
  if out="$("$@" 2>&1)"; then
    if [ -n "$out" ]; then echo "$out"; fi
    return 0
  fi
  if echo "$out" | grep -qiE "already ?exists|EntityAlreadyExists"; then
    echo "  (already exists, continuing)"
    return 0
  fi
  echo "$out" >&2
  return 1
}

# true when a bucket exists and is visible to us (only checked when APPLY=1)
bucket_exists() {
  [ "$APPLY" = "1" ] && aws s3api head-bucket --bucket "$1" >/dev/null 2>&1
}

# true when the bucket carries our tag project=global-storage
bucket_is_ours() {
  local v
  v="$(aws s3api get-bucket-tagging --bucket "$1" --query "TagSet[?Key=='project'].Value" --output text 2>/dev/null || true)"
  [ "$v" = "global-storage" ]
}

echo "== Global Storage | account $ACCOUNT_ID | region $AWS_REGION | ENV=$ENV | APPLY=$APPLY =="
if [ "$APPLY" != "1" ]; then
  echo "   (dry run: nothing will be changed. Set APPLY=1 to create resources.)"
fi
