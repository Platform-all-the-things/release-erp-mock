#!/usr/bin/env bash
# Negative checks for the erp-mock chart: the library guards must refuse these.
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
helm dependency build charts/erp-mock >/dev/null
expect_fail() {
  local why="$1"; shift
  if helm template neg charts/erp-mock "$@" >/dev/null 2>&1; then echo "FAIL guard     $why (rendered, should be refused)"; fail=1
  else echo "ok   guard     $why"; fi
}
A="${ADAPTERS:-../foundation-cluster/adapters}"
[ -d "$A" ] || A=.foundation-cluster/adapters
expect_fail "no adapter file"    -f charts/erp-mock/values-local.yaml
expect_fail "no environment"     -f "$A/local/values.yaml"
expect_fail "latest tag"         -f "$A/local/values.yaml" -f charts/erp-mock/values-local.yaml --set image.tag=latest
expect_fail "unpinned image"     -f "$A/local/values.yaml" -f charts/erp-mock/values-local.yaml --set image.digest=
expect_fail "sandbox to staging" -f "$A/gke/values.yaml" -f charts/erp-mock/values-staging.yaml --set global.org.profile=sandbox
echo "guard-checks: $([ $fail = 0 ] && echo ok || echo FAIL)"
exit $fail
