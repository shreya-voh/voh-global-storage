#!/usr/bin/env bash
# Cost alerts (AWS Budgets) and a read-only look at CloudTrail.
# CloudTrail is NOT changed by this script on purpose: see the warning below.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if [ -z "${BUDGET_EMAIL:-}" ]; then
  echo "ERROR: set BUDGET_EMAIL in config.env (who gets the cost alerts)." >&2
  exit 1
fi

echo; echo "--- cost allocation tag (so the budget can filter by project=global-storage)"
echo "The tag 'project' must be ACTIVE in Billing > Cost allocation tags. It can take up to 24 hours to appear."
run aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=project,Status=Active || \
  echo "NOTE: could not activate the tag yet (it appears after tagged resources exist). Activate it in the console later."

echo; echo "--- monthly budget"
render policies/budget.template.json budget.json
render policies/budget-notifications.template.json budget-notifications.json
run_idem aws budgets create-budget --account-id "$ACCOUNT_ID" \
  --budget file://.rendered/budget.json \
  --notifications-with-subscribers file://.rendered/budget-notifications.json

echo; echo "--- CloudTrail (read only)"
echo "WARNING: 'put-event-selectors' REPLACES all existing selectors of a trail. Do not run it blindly."
echo "1) Look at the existing trails and their selectors:"
if command -v aws >/dev/null 2>&1 && [ "$APPLY" = "1" ]; then
  aws cloudtrail describe-trails --query 'trailList[].[Name,HomeRegion,IsMultiRegionTrail,S3BucketName]' --output table || true
else
  echo "[dry-run] aws cloudtrail describe-trails"
fi
echo "2) For the trail you choose: aws cloudtrail get-event-selectors --trail-name <name>"
echo "3) MERGE this selector into the existing ones, then apply with put-event-selectors in ONE call:"
render policies/cloudtrail-data-events.template.json cloudtrail-data-events.json
cat .rendered/cloudtrail-data-events.json
