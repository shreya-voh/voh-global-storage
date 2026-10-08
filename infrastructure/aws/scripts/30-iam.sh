#!/usr/bin/env bash
# IAM roles (after the CLI instructions' step 3). No access keys are created.
#   - API role: the EC2 server uses it. Only the S3 and KMS rights the API needs, and NO delete right.
#   - Purge role: the ONLY identity allowed to delete object versions (see the bucket policy). MFA required.
#   APPLY=1 bash scripts/30-iam.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TAG="Key=project,Value=global-storage"
ROLE="$PREFIX-api-$ENV"

render policies/api-role-policy.template.json api-policy.json
render policies/trust-mfa.template.json trust-mfa.json
render policies/purge-role-policy.template.json purge-policy.json

echo; echo "--- API role $ROLE (bucket $BUCKET)"
run_idem aws iam create-policy --policy-name "$ROLE" --policy-document file://.rendered/api-policy.json --tags "$TAG"
run_idem aws iam create-role --role-name "$ROLE" --assume-role-policy-document file://policies/trust-ec2.json --tags "$TAG"
run aws iam attach-role-policy --role-name "$ROLE" --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/$ROLE"
run_idem aws iam create-instance-profile --instance-profile-name "$ROLE" --tags "$TAG"
run_idem aws iam add-role-to-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE"

echo; echo "--- purge role $PREFIX-purge"
run_idem aws iam create-role --role-name "$PREFIX-purge" --assume-role-policy-document file://.rendered/trust-mfa.json --tags "$TAG"
run aws iam put-role-policy --role-name "$PREFIX-purge" --policy-name purge-versions --policy-document file://.rendered/purge-policy.json

echo; echo "Done. No access keys were created. Attach the instance profile $ROLE to the EC2 server."
