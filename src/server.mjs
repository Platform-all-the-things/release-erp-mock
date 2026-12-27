import http from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "./app.mjs";
import { createTelemetry } from "./telemetry.mjs";

const envName = (process.env.APP_ENVIRONMENT || process.env.NODE_ENV || "local").toLowerCase();
const authMode = process.env.ERP_AUTH_MODE || (envName === "local" || envName === "test" ? "off" : "enforce");
const readToken = process.env.ERP_READ_TOKEN || "";
const writeToken = process.env.ERP_WRITE_TOKEN || "";
if (authMode === "enforce" && (!readToken || !writeToken)) {
  console.error("ERROR: ERP_READ_TOKEN and ERP_WRITE_TOKEN are required when ERP_AUTH_MODE=enforce");
  process.exit(1);
}
const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
const telemetry = createTelemetry();
const app = createApp({
  enableAdmin: process.env.ENABLE_ADMIN === "true",
  defaultPack: process.env.SEED_PACK || undefined,
  authMode,
  readToken,
  writeToken,
  openapi,
  telemetry,
});
const port = Number(process.env.PORT || 8080);
const server = http.createServer(app);
server.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ msg: "erp-mock listening", port, authMode })));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(async () => { await telemetry.flush(); process.exit(0); }));
