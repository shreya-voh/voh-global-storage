#!/usr/bin/env bash
# Steps 2 and 3 of the CLI instructions:
#   2. the logs bucket (LOGS_BUCKET)
#   3. the main bucket (BUCKET = $PREFIX-prod-$ACCOUNT_ID)
# Safe to run again. Refuses to touch any bucket that exists but is not tagged project=global-storage.
#   APPLY=1 bash scripts/20-buckets.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

guard_bucket() {   # guard_bucket <name> -> return 0 = create it, return 1 = exists and is ours
  if bucket_exists "$1"; then
    if bucket_is_ours "$1"; then
      echo "Bucket $1 already exists and is ours. Re-applying settings."
    else
      echo "ERROR: bucket $1 exists but is NOT tagged project=global-storage. Refusing to touch it." >&2
      exit 1
    fi
    return 1
  fi
  return 0
}

common_settings() {   # common_settings <bucket>
  run aws s3api put-public-access-block --bucket "$1" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  run aws s3api put-bucket-ownership-controls --bucket "$1" \
    --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
  run aws s3api put-bucket-versioning --bucket "$1" --versioning-configuration Status=Enabled
}

# ───────────── Step 2: logs bucket (SSE-S3: S3 log delivery cannot write to a KMS bucket) ─────────────
echo; echo "--- logs bucket: $LOGS_BUCKET"
if guard_bucket "$LOGS_BUCKET"; then
  run aws s3api create-bucket --bucket "$LOGS_BUCKET" --create-bucket-configuration "LocationConstraint=$AWS_REGION"
fi
common_settings "$LOGS_BUCKET"

cat > .rendered/enc-logs.json <<'EOF'
{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}
EOF
run aws s3api put-bucket-encryption --bucket "$LOGS_BUCKET" --server-side-encryption-configuration file://.rendered/enc-logs.json
run aws s3api put-bucket-tagging --bucket "$LOGS_BUCKET" \
  --tagging 'TagSet=[{Key=project,Value=global-storage},{Key=env,Value=logs}]'
run aws s3api put-bucket-lifecycle-configuration --bucket "$LOGS_BUCKET" --lifecycle-configuration file://policies/lifecycle-logs.json
render policies/logs-bucket-policy.template.json logs-policy.json
run aws s3api put-bucket-policy --bucket "$LOGS_BUCKET" --policy file://.rendered/logs-policy.json

# ───────────── Step 3: the main bucket ─────────────
echo; echo "--- main bucket: $BUCKET"

# 3.1 create it and lock it down
if guard_bucket "$BUCKET"; then
  run aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$AWS_REGION"
fi
common_settings "$BUCKET"
run aws s3api put-bucket-tagging --bucket "$BUCKET" \
  --tagging "TagSet=[{Key=project,Value=global-storage},{Key=env,Value=$ENV}]"

# 3.2 KMS encryption (with Bucket Key, so KMS cost stays small)
cat > .rendered/enc.json <<EOF
{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms","KMSMasterKeyID":"$KEY_ARN"},"BucketKeyEnabled":true}]}
EOF
run aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration file://.rendered/enc.json

# 3.3 lifecycle rules
run aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration file://policies/lifecycle.json

# 3.4 CORS (so the browser can send parts straight to S3). Needs the website address.
if [ -n "${CORS_ORIGIN:-}" ]; then
  cat > .rendered/cors.json <<EOF
{"CORSRules":[{"AllowedOrigins":["$CORS_ORIGIN"],"AllowedMethods":["PUT","GET","HEAD"],"AllowedHeaders":["*"],"ExposeHeaders":["ETag","x-amz-version-id"],"MaxAgeSeconds":3000}]}
EOF
  run aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration file://.rendered/cors.json
else
  echo "NOTE: CORS_ORIGIN is empty, so CORS was NOT set. Set it in config.env when the website address is known and run this script again."
fi

# 3.5 access logs (the logs bucket policy from step 2 must exist first)
cat > .rendered/logging.json <<EOF
{"LoggingEnabled":{"TargetBucket":"$LOGS_BUCKET","TargetPrefix":"access-logs/$ENV/"}}
EOF
run aws s3api put-bucket-logging --bucket "$BUCKET" --bucket-logging-status file://.rendered/logging.json

# 3.5b weekly inventory (used later by the reconciliation job)
render policies/inventory.template.json inventory.json
run aws s3api put-bucket-inventory-configuration --bucket "$BUCKET" --id weekly-all-objects --inventory-configuration file://.rendered/inventory.json

# 3.6 bucket policy, always last (it blocks deleting versions)
render policies/bucket-policy.template.json policy.json
run aws s3api put-bucket-policy --bucket "$BUCKET" --policy file://.rendered/policy.json

echo; echo "Done. Account-level Block Public Access was NOT touched."
