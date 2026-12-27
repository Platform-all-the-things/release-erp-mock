import { timingSafeEqual } from "node:crypto";
import { DEFAULT_SEED_PACK, getSeedPack, listSeedPacks } from "./data.mjs";
import { createTelemetry, parseTraceparent, KIND } from "./telemetry.mjs";

const SEC_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};
const ID_RE = /^[A-Za-z0-9-]{1,32}$/;
const MAX_NOTES_PER_HOLD = 100;
const json = (res, code, body) => {
  const text = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(text), ...SEC_HEADERS });
  res.end(text);
};
const problem = (res, code, title, detail) => json(res, code, { title, detail, status: code });
const hasOwn = (obj, k) => Boolean(obj && typeof obj === "object" && Object.hasOwn(obj, k));
const safeEqual = (given, expected) => {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw Object.assign(new Error("body too large"), { code: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("invalid JSON"), { code: 400 }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw Object.assign(new Error("body must be a JSON object"), { code: 400 });
  }
  return parsed;
}

// Returns a request handler bound to its own in-memory state.
export function createApp({
  enableAdmin = false,
  defaultPack = DEFAULT_SEED_PACK,
  openapi = "",
  telemetry = createTelemetry({ env: {} }),
  authMode = "off",
  readToken = "",
  writeToken = "",
} = {}) {
  const initial = getSeedPack(defaultPack);
  if (!initial) {
    throw new Error(`Unknown default seed pack: ${defaultPack}`);
  }
  let db = initial.data;
  let activeSeed = initial.meta;
  let resetCount = 0;

  const checkAuth = (req, kind) => {
    if (authMode !== "enforce") return true;
    const hdr = String(req.headers.authorization || "");
    const tok = hdr.startsWith("Bearer ") ? hdr.slice(7).trim() : "";
    if (kind === "write") return safeEqual(tok, writeToken);
    return safeEqual(tok, readToken) || safeEqual(tok, writeToken);
  };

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
        res.writeHead(200, { "content-type": "application/yaml", ...SEC_HEADERS });
        return res.end(openapi);
      }
      if (parts[0] !== "v1") return problem(res, 404, "Not found", url.pathname);

      const isWrite = m !== "GET" && m !== "HEAD";
      if (!checkAuth(req, isWrite ? "write" : "read")) {
        return problem(res, 401, "Unauthorized", "valid bearer token is required");
      }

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
        if (!ID_RE.test(parts[2]) || !hasOwn(db.holds, parts[2])) return problem(res, 404, "Hold not found", parts[2]);
        const hold = db.holds[parts[2]];
        if (m === "GET" && parts.length === 3) return json(res, 200, hold);
        if (m === "POST" && parts[3] === "notes" && parts.length === 4) {
          const b = await readJson(req);
          if (typeof b.author !== "string" || !b.author.trim() || typeof b.text !== "string" || !b.text.trim()) {
            return problem(res, 400, "Invalid note", "author and text are required strings");
          }
          if (hold.notes.length >= MAX_NOTES_PER_HOLD) {
            return problem(res, 409, "Note limit reached", `maximum ${MAX_NOTES_PER_HOLD} notes per hold`);
          }
          const note = { author: b.author.trim().slice(0, 128), text: b.text.slice(0, 2000), at: new Date().toISOString() };
          hold.notes.push(note);
          return json(res, 201, note);
        }
        if (m === "POST" && parts[3] === "release" && parts.length === 4) {
          const b = await readJson(req);
          if (typeof b.releasedBy !== "string" || !b.releasedBy.trim() || typeof b.reason !== "string" || !b.reason.trim()) {
            return problem(res, 400, "Invalid release", "releasedBy and reason are required strings");
          }
          if (hold.status !== "open") return problem(res, 409, "Hold not open", `status is ${hold.status}`);
          hold.status = "released";
          hold.releasedBy = b.releasedBy.trim().slice(0, 128);
          hold.releaseReason = b.reason.slice(0, 2000);
          hold.releasedAt = new Date().toISOString();
          return json(res, 200, hold);
        }
      }
      if (m === "GET" && parts[1] === "customers" && parts[2]) {
        if (!ID_RE.test(parts[2]) || !hasOwn(db.customers, parts[2])) return problem(res, 404, "Customer not found", parts[2]);
        const c = db.customers[parts[2]];
        if (parts[3] === "invoices" && parts.length === 4) return json(res, 200, { items: db.invoices.filter((i) => i.customerId === c.id) });
        if (parts.length === 3) {
          const overdue = db.invoices.filter((i) => i.customerId === c.id && i.status === "overdue");
          return json(res, 200, { ...c, overdueCount: overdue.length, overdueAmount: overdue.reduce((s, i) => s + i.amount, 0) });
        }
      }
      if (m === "GET" && parts[1] === "orders" && parts[2] && parts.length === 3) {
        if (!ID_RE.test(parts[2]) || !hasOwn(db.orders, parts[2])) return problem(res, 404, "Order not found", parts[2]);
        return json(res, 200, db.orders[parts[2]]);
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
        if (!ID_RE.test(parts[2]) || !hasOwn(db.quotes, parts[2])) return problem(res, 404, "Quote not found", parts[2]);
        return json(res, 200, db.quotes[parts[2]]);
      }
      if (enableAdmin && m === "GET" && url.pathname === "/v1/admin/seed-packs") {
        return json(res, 200, { active: activeSeed.id, items: listSeedPacks() });
      }
      if (enableAdmin && m === "POST" && url.pathname === "/v1/admin/reset") {
        const b = await readJson(req);
        const targetPack = b.pack === undefined ? defaultPack : b.pack;
        const next = typeof targetPack === "string" ? getSeedPack(targetPack) : null;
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
      const code = e.code === 413 || e.code === 400 ? e.code : 500;
      return problem(res, code, "Request failed", code >= 500 ? "internal error" : e.message);
    }
  }
}
