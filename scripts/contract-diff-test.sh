#!/usr/bin/env bash
# Capability 2.1 tests:
#  1. Positive: current openapi.yaml has no breaking changes against base (origin/main).
#  2. Positive: additive endpoint change passes oasdiff breaking gate.
#  3. Negative: removing an existing endpoint fails oasdiff breaking gate.
#  4. Negative: adding a required request body property fails oasdiff breaking gate.
#  5. Negative: removing a query parameter enum value fails oasdiff breaking gate.
set -euo pipefail
cd "$(dirname "$0")/.."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1. Live PR contract check against base ref.
scripts/contract-diff.sh

# Generate mutated OpenAPI fixtures from the live openapi.yaml using Python + PyYAML (or Node).
python3 - "$WORK" <<'PY'
import copy, os, sys, yaml

work = sys.argv[1]
with open("openapi.yaml", encoding="utf-8") as fh:
    base = yaml.safe_load(fh)

# Positive fixture: additive non-breaking endpoint.
additive = copy.deepcopy(base)
additive["paths"]["/v1/catalog/status"] = {
    "get": {
        "operationId": "catalogStatus",
        "responses": {"200": {"description": "ok"}},
    }
}
with open(os.path.join(work, "additive.yaml"), "w", encoding="utf-8") as fh:
    yaml.safe_dump(additive, fh, sort_keys=False)

# Negative fixture 1: removed endpoint.
removed_endpoint = copy.deepcopy(base)
del removed_endpoint["paths"]["/v1/holds/{id}/release"]
with open(os.path.join(work, "removed-endpoint.yaml"), "w", encoding="utf-8") as fh:
    yaml.safe_dump(removed_endpoint, fh, sort_keys=False)

# Negative fixture 2: new required request property on POST /v1/holds/{id}/notes.
new_required = copy.deepcopy(base)
notes_schema = (
    new_required["paths"]["/v1/holds/{id}/notes"]["post"]["requestBody"]["content"]
    ["application/json"]["schema"]
)
notes_schema["required"].append("ticketId")
notes_schema["properties"]["ticketId"] = {"type": "string"}
with open(os.path.join(work, "new-required-field.yaml"), "w", encoding="utf-8") as fh:
    yaml.safe_dump(new_required, fh, sort_keys=False)

# Negative fixture 3: removed enum value from GET /v1/holds stage query param.
removed_enum = copy.deepcopy(base)
for p in removed_enum["paths"]["/v1/holds"]["get"]["parameters"]:
    if p["name"] == "stage":
        p["schema"]["enum"] = ["credit"]
with open(os.path.join(work, "removed-enum.yaml"), "w", encoding="utf-8") as fh:
    yaml.safe_dump(removed_enum, fh, sort_keys=False)
PY

echo "=== Positive test: additive endpoint ==="
scripts/contract-diff.sh openapi.yaml "$WORK/additive.yaml"

expect_breaking() {
  local label="$1"
  local candidate="$2"
  local expected_pattern="$3"
  local out="$WORK/out.txt"
  if scripts/contract-diff.sh openapi.yaml "$candidate" >"$out" 2>&1; then
    cat "$out"
    echo "FAIL negative test ($label): breaking change was NOT rejected"
    exit 1
  fi
  if ! grep -Eq "$expected_pattern" "$out"; then
    cat "$out"
    echo "FAIL negative test ($label): failed without expected diagnostic matching /$expected_pattern/"
    exit 1
  fi
  echo "ok   negative test ($label): breaking change refused as expected"
}

echo "=== Negative tests ==="
expect_breaking "removed endpoint" "$WORK/removed-endpoint.yaml" "api-path-removed-without-deprecation|endpoint-removed"
expect_breaking "new required request property" "$WORK/new-required-field.yaml" "request-property-became-required|new-required-request-property"
expect_breaking "removed query enum value" "$WORK/removed-enum.yaml" "request-parameter-enum-value-removed"

echo "contract-diff-test: ok"
