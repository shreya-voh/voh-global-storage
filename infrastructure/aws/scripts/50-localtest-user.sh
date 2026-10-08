#!/usr/bin/env bash
# A LIMITED IAM user so you can run the API on a laptop and test it against the real bucket.
#
#   What it can do : upload, read and cancel uploads ONLY under  clients/zz-test/  (the test client),
#                    and use our KMS key.
#   What it cannot : touch any other folder of the bucket, delete anything, change anything in AWS.
#   Cleanup        : objects under clients/zz-test/ are deleted by a lifecycle rule after 1 day.
#                    Delete the user and its key when testing is over (the commands are printed at the end).
#
#   APPLY=1 bash scripts/50-localtest-user.sh                  creates the user and the policy
#   APPLY=1 CREATE_KEY=1 bash scripts/50-localtest-user.sh     also creates an access key (printed ONCE)
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

USER_NAME="$PREFIX-localtest"
TAG="Key=project,Value=global-storage"

render policies/localtest-user-policy.template.json localtest-policy.json
echo; echo "--- user $USER_NAME"
run_idem aws iam create-user --user-name "$USER_NAME" --tags "$TAG"
run_idem aws iam create-policy --policy-name "$USER_NAME" --policy-document file://.rendered/localtest-policy.json --tags "$TAG"
run aws iam attach-user-policy --user-name "$USER_NAME" --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/$USER_NAME"

if [ "${CREATE_KEY:-0}" = "1" ]; then
  echo
  echo "=== COPY the AccessKeyId and SecretAccessKey now. AWS shows the secret ONLY ONCE."
  echo "=== Type them into  aws configure --profile voh-gs  on your PC. Do NOT paste them in chat."
  run aws iam create-access-key --user-name "$USER_NAME"
else
  echo; echo "(no access key created. Add CREATE_KEY=1 when you are ready.)"
fi

cat <<EOF

When testing is over, remove everything with:
  aws iam list-access-keys --user-name $USER_NAME
  aws iam delete-access-key --user-name $USER_NAME --access-key-id <the id>
  aws iam detach-user-policy --user-name $USER_NAME --policy-arn arn:aws:iam::$ACCOUNT_ID:policy/$USER_NAME
  aws iam delete-user --user-name $USER_NAME
EOF
