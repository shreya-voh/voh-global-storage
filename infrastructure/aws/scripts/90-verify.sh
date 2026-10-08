#!/usr/bin/env bash
# Step 4 of the CLI instructions: prove that it works.
#   bash scripts/90-verify.sh
# Settings are only READ. The upload test writes two tiny objects under _phase1-test/ in the
# prod bucket (there is no dev bucket). A lifecycle rule deletes them after 1 day.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
set +e   # keep going after a failed check; we count failures

FAILS=0
TAB=$'	'
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; FAILS=$((FAILS + 1)); }
expect() {   # expect <description> <actual> <expected>
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 (got '$2', wanted '$3')"; fi
}

echo; echo "=== $ENV: $BUCKET"
expect "Block Public Access (4 settings)" \
  "$(aws s3api get-public-access-block --bucket "$BUCKET" --query 'PublicAccessBlockConfiguration.[BlockPublicAcls,IgnorePublicAcls,BlockPublicPolicy,RestrictPublicBuckets]' --output text 2>&1)" "True${TAB}True${TAB}True${TAB}True"
expect "Versioning" "$(aws s3api get-bucket-versioning --bucket "$BUCKET" --query Status --output text 2>&1)" "Enabled"
expect "Default encryption is KMS" \
  "$(aws s3api get-bucket-encryption --bucket "$BUCKET" --query 'ServerSideEncryptionConfiguration.Rules[0].ApplyServerSideEncryptionByDefault.SSEAlgorithm' --output text 2>&1)" "aws:kms"
expect "Encryption uses OUR key" \
  "$(aws s3api get-bucket-encryption --bucket "$BUCKET" --query 'ServerSideEncryptionConfiguration.Rules[0].ApplyServerSideEncryptionByDefault.KMSMasterKeyID' --output text 2>&1)" "$KEY_ARN"
expect "Bucket Key enabled" \
  "$(aws s3api get-bucket-encryption --bucket "$BUCKET" --query 'ServerSideEncryptionConfiguration.Rules[0].BucketKeyEnabled' --output text 2>&1)" "True"
if aws s3api get-bucket-lifecycle-configuration --bucket "$BUCKET" --query 'Rules[].ID' --output text 2>&1 | grep -q "abort-incomplete-multipart-7d"; then
  pass "Lifecycle: abort incomplete uploads after 7 days"; else fail "Lifecycle rule missing"; fi
if aws s3api get-bucket-policy --bucket "$BUCKET" --query Policy --output text 2>&1 | grep -q "DenyInsecureTransport"; then
  pass "Bucket policy: HTTPS only"; else fail "Bucket policy missing"; fi
expect "Tag project" "$(aws s3api get-bucket-tagging --bucket "$BUCKET" --query "TagSet[?Key=='project'].Value" --output text 2>&1)" "global-storage"

echo; echo "=== Functional test (tiny files under _phase1-test/, deleted after 1 day)"
KEY="_phase1-test/hello-$(date +%s).txt"
echo "phase 1 test $(date)" > .rendered/hello.txt

aws s3api put-object --bucket "$BUCKET" --key "$KEY" --body .rendered/hello.txt --storage-class GLACIER_IR >/dev/null 2>&1 \
  && pass "Upload as GLACIER_IR (no encryption header sent)" || fail "Upload failed"
HEAD="$(aws s3api head-object --bucket "$BUCKET" --key "$KEY" --query '[StorageClass,ServerSideEncryption]' --output text 2>&1)"
expect "Stored as GLACIER_IR and encrypted with KMS (default encryption)" "$HEAD" "GLACIER_IR${TAB}aws:kms"
aws s3api get-object --bucket "$BUCKET" --key "$KEY" .rendered/hello-back.txt >/dev/null 2>&1 && cmp -s .rendered/hello.txt .rendered/hello-back.txt \
  && pass "Instant read-back works (no restore step)" || fail "Read-back failed"

head -c 20971520 /dev/urandom > .rendered/big.bin
aws s3 cp .rendered/big.bin "s3://$BUCKET/_phase1-test/big.bin" --storage-class GLACIER_IR >/dev/null 2>&1 \
  && pass "Multipart upload (20 MB file)" || fail "Multipart upload failed"
expect "Multipart object is GLACIER_IR" \
  "$(aws s3api head-object --bucket "$BUCKET" --key _phase1-test/big.bin --query StorageClass --output text 2>&1)" "GLACIER_IR"

CODE="$(curl -s -o /dev/null -w '%{http_code}' "https://$BUCKET.s3.$AWS_REGION.amazonaws.com/$KEY")"
expect "Anonymous access is refused (HTTP 403)" "$CODE" "403"

VID="$(aws s3api head-object --bucket "$BUCKET" --key "$KEY" --query VersionId --output text 2>/dev/null)"
if aws s3api delete-object-version --bucket "$BUCKET" --key "$KEY" --version-id "$VID" >/dev/null 2>&1; then
  fail "Deleting a version was ALLOWED (it must be denied)"; else pass "Deleting a version is denied"; fi
rm -f .rendered/hello.txt .rendered/hello-back.txt .rendered/big.bin

echo; echo "=== Info (not pass/fail): account-level Block Public Access must stay as it was"
aws s3control get-public-access-block --account-id "$ACCOUNT_ID" --output text 2>&1 | head -3

echo; if [ "$FAILS" = "0" ]; then echo "ALL CHECKS PASSED"; else echo "$FAILS CHECK(S) FAILED"; fi
exit "$FAILS"
