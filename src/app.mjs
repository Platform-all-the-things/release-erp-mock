import { DEFAULT_SEED_PACK, getSeedPack, listSeedPacks } from "./data.mjs";
import { createTelemetry, parseTraceparent, KIND } from "./telemetry.mjs";

const json = (res, code, body) => {
  const text = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
};
const problem = (res, code, title, detail) => json(res, code, { title, detail, status: code });

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw Object.assign(new Error("body too large"), { code: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("invalid JSON"), { code: 400 }); }
}

// Returns a request handler bound to its own in-memory state.
export function createApp({
  enableAdmin = false,
  defaultPack = DEFAULT_SEED_PACK,
  openapi = "",
  telemetry = createTelemetry({ env: {} }),
} = {}) {
  const initial = getSeedPack(defaultPack);
  if (!initial) {
    throw new Error(`Unknown default seed pack: ${defaultPack}`);
  }
  let db = initial.data;
  let activeSeed = initial.meta;
  let resetCount = 0;

  // One server span per request, joined to the caller's trace through the traceparent header.
  return function handle(req, res) {
    const path = new URL(req.url, "http://x").pathname;
    const route = path.replace(/^(\/v1\/(?:holds|customers|orders|quotes))\/[^/]+/, "$1/:id");
    return telemetry.withSpan(`${req.method} ${route}`, {
      kind: KIND.SERVER,
      parent: parseTraceparent(req.headers.traceparent),
      attributes: { "http.request.method": req.method, "url.path": path, "http.route": route },
    }, async (span) => {
      await route_(req, res);
      span.setAttribute("http.response.status_code", res.statusCode);
      if (res.statusCode >= 500) span.setError(`HTTP ${res.statusCode}`);
    });
  };

  async function route_(req, res) {
    const url = new URL(req.url, "http://x");
    const parts = url.pathname.split("/").filter(Boolean);
    const m = req.method;
    try {
      if (m === "GET" && url.pathname === "/healthz") {
        return json(res, 200, { status: "ok", seedPack: activeSeed.id, seedVersion: activeSeed.version });
      }
      if (m === "GET" && url.pathname === "/openapi.yaml") {
        res.writeHead(200, { "content-type": "application/yaml" });
        return res.end(openapi);
      }
      if (parts[0] !== "v1") return problem(res, 404, "Not found", url.pathname);

      if (m === "GET" && url.pathname === "/v1/seed") {
        return json(res, 200, {
          pack: activeSeed.id,
          version: activeSeed.version,
          description: activeSeed.description,
          checksum: activeSeed.checksum,
          counts: activeSeed.counts,
          resetCount,
        });
      }

      if (m === "GET" && parts[1] === "holds" && parts.length === 2) {
        const status = url.searchParams.get("status");
        const stage = url.searchParams.get("stage");
        let list = Object.values(db.holds);
        if (status) list = list.filter((h) => h.status === status);
        if (stage) list = list.filter((h) => h.stage === stage);
        return json(res, 200, { items: list });
      }
      if (parts[1] === "holds" && parts.length >= 3) {
        const hold = db.holds[parts[2]];
        if (!hold) return problem(res, 404, "Hold not found", parts[2]);
        if (m === "GET" && parts.length === 3) return json(res, 200, hold);
        if (m === "POST" && parts[3] === "notes") {
          const b = await readJson(req);
          if (!b.author || !b.text) return problem(res, 400, "Invalid note", "author and text are required");
          const note = { author: String(b.author), text: String(b.text).slice(0, 2000), at: new Date().toISOString() };
          hold.notes.push(note);
          return json(res, 201, note);
        }
        if (m === "POST" && parts[3] === "release") {
          const b = await readJson(req);
          if (!b.releasedBy || !b.reason) return problem(res, 400, "Invalid release", "releasedBy and reason are required");
          if (hold.status !== "open") return problem(res, 409, "Hold not open", `status is ${hold.status}`);
          hold.status = "released";
          hold.releasedBy = String(b.releasedBy);
          hold.releaseReason = String(b.reason).slice(0, 2000);
          hold.releasedAt = new Date().toISOString();
          return json(res, 200, hold);
        }
      }
      if (m === "GET" && parts[1] === "customers" && parts[2]) {
        const c = db.customers[parts[2]];
        if (!c) return problem(res, 404, "Customer not found", parts[2]);
        if (parts[3] === "invoices") return json(res, 200, { items: db.invoices.filter((i) => i.customerId === c.id) });
        if (parts.length === 3) {
          const overdue = db.invoices.filter((i) => i.customerId === c.id && i.status === "overdue");
          return json(res, 200, { ...c, overdueCount: overdue.length, overdueAmount: overdue.reduce((s, i) => s + i.amount, 0) });
        }
      }
      if (m === "GET" && parts[1] === "orders" && parts[2] && parts.length === 3) {
        const o = db.orders[parts[2]];
        return o ? json(res, 200, o) : problem(res, 404, "Order not found", parts[2]);
      }
      if (m === "GET" && parts[1] === "quotes" && parts.length === 2) {
        const status = url.searchParams.get("status");
        const customerId = url.searchParams.get("customerId");
        let list = Object.values(db.quotes);
        if (status) list = list.filter((q) => q.status === status);
        if (customerId) list = list.filter((q) => q.customerId === customerId);
        return json(res, 200, { items: list });
      }
      if (m === "GET" && parts[1] === "quotes" && parts[2] && parts.length === 3) {
        const q = db.quotes[parts[2]];
        return q ? json(res, 200, q) : problem(res, 404, "Quote not found", parts[2]);
      }
      if (enableAdmin && m === "GET" && url.pathname === "/v1/admin/seed-packs") {
        return json(res, 200, { active: activeSeed.id, items: listSeedPacks() });
      }
      if (enableAdmin && m === "POST" && url.pathname === "/v1/admin/reset") {
        const b = await readJson(req);
        if (b !== null && typeof b !== "object") {
          return problem(res, 400, "Invalid reset request", "body must be a JSON object");
        }
        const targetPack = b.pack === undefined ? defaultPack : b.pack;
        const next = getSeedPack(targetPack);
        if (!next) {
          return problem(res, 400, "Unknown seed pack", `pack "${String(targetPack)}" is not registered`);
        }
        db = next.data;
        activeSeed = next.meta;
        resetCount += 1;
        return json(res, 200, {
          status: "reset",
          pack: activeSeed.id,
          version: activeSeed.version,
          checksum: activeSeed.checksum,
          counts: activeSeed.counts,
          resetCount,
        });
      }
      return problem(res, 404, "Not found", `${m} ${url.pathname}`);
    } catch (e) {
      return problem(res, e.code === 413 || e.code === 400 ? e.code : 500, "Request failed", e.message);
    }
  }
}
