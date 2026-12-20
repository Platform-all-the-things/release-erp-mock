import http from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "./app.mjs";

const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");
const app = createApp({ enableAdmin: process.env.ENABLE_ADMIN === "true", openapi });
const port = Number(process.env.PORT || 8080);
const server = http.createServer(app);
server.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ msg: "erp-mock listening", port })));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
