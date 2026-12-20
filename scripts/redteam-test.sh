#!/usr/bin/env bash
# Runs the isolated red-team suite (capability row 2.5 / S5.3) in Docker Compose.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE_FILE="redteam/docker-compose.yml"
PROJECT_NAME="erp-redteam-$$"

cleanup() {
  docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "==> Building and starting isolated red-team Docker Compose stack"
docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" up -d --build --wait

echo "==> Running adversarial red-team test suite"
node redteam/run-redteam.mjs

echo "redteam-test: ok"
