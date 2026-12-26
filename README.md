# release-erp-mock

Mock ERP for the Hold Desk demo. One REST service with an OpenAPI file and fictional order-to-cash data. It is not a real ERP and holds no real data.

Part of the Hold Desk demo: `frontend -> backend -> agent -> [skill, LiteLLM, MCP] -> mock ERP`. Owned by `platform-foundation` (profile `release`).

## Develop

```
npm test          # Node 22, no dependencies
npm start         # listens on :8080
```

## Deploy (Helm)

`charts/erp-mock` builds on the shared `platform-service` library chart (pulled from `oci://ghcr.io/platform-all-the-things/charts`, a private package: CI logs in with the workflow token, so this repo needs Read on the package; locally run `helm registry login ghcr.io` first).

```
helm dependency build charts/erp-mock
helm install erp-mock charts/erp-mock -n release-hold-desk \
  -f <foundation-cluster>/adapters/local/values.yaml -f charts/erp-mock/values-local.yaml \
  --set image.digest=sha256:<digest>
```

Tiers: `values-local.yaml`, `values-staging.yaml`, `values-production.yaml`. Local runs on kind; staging and production target GKE and AKS through the cloud adapters.

## Releasing

Images are built for `linux/amd64` and `linux/arm64`. The chart ships with a placeholder digest; a release stamps the real image digest before the chart is published. **Nothing is published to GHCR from CI yet** (chart publishing runs only from a `v*.*.*` tag on a commit reachable from `main`, and image publishing is not wired up until it is approved).

## Checks

CI runs unit tests, a native amd64 and arm64 image build with a smoke run, the governance Helm render matrix (lint, kubeconform, policy) for every cloud adapter and environment, guard checks, and the org forbidden-terms, secret and licence scans.

## Telemetry

Follows `docs/telemetry-contract.md` in foundation-observability. Resource attributes (`service.name`, `service.version`, `deployment.environment.name`, `org.profile`, `org.owner`, `org.repo`) come from `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES`, which the `platform-service` chart sets. Spans go as OTLP/HTTP JSON to `OTEL_EXPORTER_OTLP_ENDPOINT`; with none set nothing is exported. The caller's `traceparent` header is honoured, so a request is one trace across backend, tool server and ERP. Each request is a server span (`http.route` is a low-cardinality template, for the MCP server `mcp.method.name` and `gen_ai.tool.name` are set on `tools/call`).
