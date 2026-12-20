import http from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "./app.mjs";
import { createTelemetry } from "./telemetry.mjs";

const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
const telemetry = createTelemetry();
const app = createApp({
  enableAdmin: process.env.ENABLE_ADMIN === "true",
  defaultPack: process.env.SEED_PACK || undefined,
  openapi,
  telemetry,
});
const port = Number(process.env.PORT || 8080);
const server = http.createServer(app);
server.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ msg: "erp-mock listening", port })));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(async () => { await telemetry.flush(); process.exit(0); }));
