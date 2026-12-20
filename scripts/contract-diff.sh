#!/usr/bin/env bash
# Capability 2.1: OpenAPI breaking-change contract diff using pinned tufin/oasdiff.
# Usage:
#   scripts/contract-diff.sh [BASE_SPEC] [HEAD_SPEC]
# When BASE_SPEC is omitted, compares git ref BASE_REF (default origin/main) openapi.yaml
# against the working tree openapi.yaml.
set -euo pipefail
cd "$(dirname "$0")/.."

OASDIFF_IMAGE="docker.io/tufin/oasdiff:v1.11.7@sha256:d6f1e645251cc1da527311955347d8ce8bd2b7ed09bcce07176b2577b8daf19c"
BASE_REF="${BASE_REF:-origin/main}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ "$#" -ge 2 ]; then
  cp "$1" "$WORK/base.yaml"
  cp "$2" "$WORK/head.yaml"
else
  HEAD_SPEC="${1:-openapi.yaml}"
  if git rev-parse --verify "${BASE_REF}:openapi.yaml" >/dev/null 2>&1; then
    git show "${BASE_REF}:openapi.yaml" > "$WORK/base.yaml"
  else
    cp "$HEAD_SPEC" "$WORK/base.yaml"
  fi
  cp "$HEAD_SPEC" "$WORK/head.yaml"
fi

echo "== oasdiff changelog =="
docker run --rm -v "$WORK:/specs:ro" "$OASDIFF_IMAGE" \
  changelog /specs/base.yaml /specs/head.yaml

echo "== oasdiff breaking (fail on ERR) =="
docker run --rm -v "$WORK:/specs:ro" "$OASDIFF_IMAGE" \
  breaking /specs/base.yaml /specs/head.yaml --fail-on ERR

echo "contract-diff: ok"
