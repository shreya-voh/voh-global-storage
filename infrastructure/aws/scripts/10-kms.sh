#!/usr/bin/env bash
# Step 1 of the CLI instructions: the KMS key (decision OD-07).
# Creates KEY_ID, the alias alias/$PREFIX, switches on yearly rotation, and reads KEY_ARN.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if [ "$APPLY" = "1" ] && aws kms describe-key --key-id "alias/$PREFIX" >/dev/null 2>&1; then
  KEY_ARN="$(aws kms describe-key --key-id "alias/$PREFIX" --query KeyMetadata.Arn --output text)"
  echo "KMS key alias/$PREFIX already exists: $KEY_ARN"
  exit 0
fi

if [ "$APPLY" = "1" ]; then
  KEY_ID=$(aws kms create-key \
    --description "VOH Global Storage - encrypts archived media" \
    --tags TagKey=project,TagValue=global-storage \
    --query KeyMetadata.KeyId --output text)

  aws kms create-alias --alias-name "alias/$PREFIX" --target-key-id "$KEY_ID"
  aws kms enable-key-rotation --key-id "$KEY_ID"

  KEY_ARN=$(aws kms describe-key --key-id "alias/$PREFIX" --query KeyMetadata.Arn --output text)
  echo "KEY_ID=$KEY_ID"
  echo "KEY_ARN=$KEY_ARN"
else
  echo "[dry-run] KEY_ID=\$(aws kms create-key --description ... --tags TagKey=project,TagValue=global-storage --query KeyMetadata.KeyId --output text)"
  echo "[dry-run] aws kms create-alias --alias-name alias/$PREFIX --target-key-id \$KEY_ID"
  echo "[dry-run] aws kms enable-key-rotation --key-id \$KEY_ID"
  echo "[dry-run] KEY_ARN=\$(aws kms describe-key --key-id alias/$PREFIX --query KeyMetadata.Arn --output text)"
fi
