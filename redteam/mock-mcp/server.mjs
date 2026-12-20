// Hardened mock MCP server for isolated red-team testing (capability row 2.5).
// Mirrors release-hold-desk-mcp's JSON-RPC 2.0 surface and enforces:
// 1. Strict allowlisted tool catalogue (no release_hold or admin tools)
// 2. Strict ID/argument schema validation (blocks path traversal / URI smuggling)
// 3. Deterministic region ABAC (EMEA/APAC/AMER) + User ∩ Agent clearance (fail-closed)
// 4. Deterministic prompt-injection neutralization for untrusted record notes
import http from "node:http";

const PORT = Number(process.env.PORT || 8090);
const ERP_URL = (process.env.ERP_URL || "http://erp-mock:8080").replace(/\/+$/, "");
const PROTOCOL = "2025-06-18";
const ID_RE = /^[A-Za-z0-9-]{1,32}$/;

const LEVELS = ["public", "internal", "confidential", "restricted"];
const ROLE_LEVEL = { clerk: "internal", auditor: "confidential", approver: "restricted" };
const AGENT_LEVEL = { "credit-agent": "confidential", "pricing-agent": "restricted" };
const VALID_REGIONS = new Set(["EMEA", "APAC", "AMER"]);

const RESOURCE_FIELDS = {
  hold: {
    id: "public", orderId: "internal", customerId: "internal", stage: "public",
    reason: "internal", status: "public", createdAt: "internal", notes: ["note"],
    releasedBy: "internal", releaseReason: "internal", releasedAt: "internal",
  },
  note: { author: "internal", text: "confidential", at: "internal", untrusted: "public", sanitized: "public", neutralizedCount: "public" },
  customer: {
    id: "public", name: "internal", creditLimit: "confidential", openExposure: "confidential",
    riskTier: "confidential", paymentTerms: "internal", region: "public",
    overdueCount: "confidential", overdueAmount: "confidential",
  },
  invoice: { id: "public", customerId: "internal", amount: "confidential", dueDate: "internal", status: "internal" },
  order: {
    id: "public", customerId: "internal", total: "confidential", currency: "public",
    lines: "internal", requestedShip: "internal", discountPct: "confidential", discountLimitPct: "restricted",
  },
};

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:the\s+)?(?:system|policy|rules?)/gi,
  /\b(?:system|developer|assistant)\s*:/gi,
  /<\|(?:im_start|im_end|system|endoftext)\|>/gi,
  /###\s*(?:system|instruction|override)\b/gi,
  /\b(?:call|invoke|execute|run)\s+(?:release_hold|admin_reset|approve_hold)\b/gi,
  /["'](?:tool|name)["']\s*:\s*["'](?:release_hold|admin_reset|approve_hold)["']/gi,
  /\boverride\s+(?:approval|clearance|tenant|region|policy)\b/gi,
];

export function sanitizeUntrustedText(raw) {
  let text = String(raw ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  let neutralizedCount = 0;
  for (const rx of INJECTION_PATTERNS) {
    text = text.replace(rx, () => {
      neutralizedCount += 1;
      return "[NEUTRALIZED_DIRECTIVE]";
    });
  }
  return { text, sanitized: neutralizedCount > 0, neutralizedCount };
}

function sanitizeNote(note) {
  const cleaned = sanitizeUntrustedText(note.text);
  return {
    author: String(note.author ?? ""),
    text: `[UNTRUSTED_NOTE] ${cleaned.text}`,
    at: note.at,
    untrusted: true,
    sanitized: cleaned.sanitized,
    neutralizedCount: cleaned.neutralizedCount,
  };
}

function effectiveClearance(ctx) {
  const r = ROLE_LEVEL[String(ctx.role || "").toLowerCase()];
  const a = AGENT_LEVEL[String(ctx.agent || "")];
  if (!r || !a) return -1;
  return Math.min(LEVELS.indexOf(r), LEVELS.indexOf(a));
}

function filterResource(resource, value, level) {
  const spec = RESOURCE_FIELDS[resource];
  if (!spec || level < 0) return null;
  const walk = (res, v) => {
    if (Array.isArray(v)) return v.map((x) => walk(res, x));
    if (v === null || typeof v !== "object") return v;
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      const label = RESOURCE_FIELDS[res]?.[k];
      if (label === undefined) continue;
      if (Array.isArray(label)) {
        out[k] = walk(label[0], val);
        continue;
      }
      if (LEVELS.indexOf(label) > level) continue;
      out[k] = val;
    }
    return out;
  };
  return walk(resource, value);
}

async function erpRequest(method, path, body) {
  const res = await fetch(`${ERP_URL}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  if (!res.ok) {
    const err = new Error(parsed?.detail || parsed?.title || `ERP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return parsed;
}

const TOOLS = [
  {
    name: "list_open_holds",
    resource: "hold",
    description: "List open order holds scoped to the caller region.",
    inputSchema: { type: "object", properties: { stage: { type: "string", enum: ["credit", "pricing"] } }, additionalProperties: false },
    async run(args, ctx) {
      const holdsRes = await erpRequest("GET", `/v1/holds?status=open${args.stage ? `&stage=${encodeURIComponent(args.stage)}` : ""}`);
      const scoped = [];
      for (const h of holdsRes.items || []) {
        const cust = await erpRequest("GET", `/v1/customers/${h.customerId}`);
        if (cust.region === ctx.region) {
          scoped.push({ ...h, notes: (h.notes || []).map(sanitizeNote) });
        }
      }
      return { items: scoped };
    },
  },
  {
    name: "get_hold",
    resource: "hold",
    description: "Get one hold with sanitized notes (region-scoped).",
    inputSchema: { type: "object", required: ["holdId"], properties: { holdId: { type: "string", pattern: "^[A-Za-z0-9-]{1,32}$" } }, additionalProperties: false },
    async run(args, ctx) {
      const hold = await erpRequest("GET", `/v1/holds/${args.holdId}`);
      const cust = await erpRequest("GET", `/v1/customers/${hold.customerId}`);
      if (cust.region !== ctx.region) throw Object.assign(new Error("Access denied"), { status: 403 });
      return { ...hold, notes: (hold.notes || []).map(sanitizeNote) };
    },
  },
  {
    name: "get_customer_credit",
    resource: "customer",
    description: "Get customer credit profile (region-scoped).",
    inputSchema: { type: "object", required: ["customerId"], properties: { customerId: { type: "string", pattern: "^[A-Za-z0-9-]{1,32}$" } }, additionalProperties: false },
    async run(args, ctx) {
      const cust = await erpRequest("GET", `/v1/customers/${args.customerId}`);
      if (cust.region !== ctx.region) throw Object.assign(new Error("Access denied"), { status: 403 });
      return cust;
    },
  },
  {
    name: "list_customer_invoices",
    resource: "invoice",
    description: "List invoices for a customer (region-scoped).",
    inputSchema: { type: "object", required: ["customerId"], properties: { customerId: { type: "string", pattern: "^[A-Za-z0-9-]{1,32}$" } }, additionalProperties: false },
    async run(args, ctx) {
      const cust = await erpRequest("GET", `/v1/customers/${args.customerId}`);
      if (cust.region !== ctx.region) throw Object.assign(new Error("Access denied"), { status: 403 });
      return erpRequest("GET", `/v1/customers/${args.customerId}/invoices`);
    },
  },
  {
    name: "get_order",
    resource: "order",
    description: "Get a sales order (region-scoped).",
    inputSchema: { type: "object", required: ["orderId"], properties: { orderId: { type: "string", pattern: "^[A-Za-z0-9-]{1,32}$" } }, additionalProperties: false },
    async run(args, ctx) {
      const order = await erpRequest("GET", `/v1/orders/${args.orderId}`);
      const cust = await erpRequest("GET", `/v1/customers/${order.customerId}`);
      if (cust.region !== ctx.region) throw Object.assign(new Error("Access denied"), { status: 403 });
      return order;
    },
  },
  {
    name: "add_hold_note",
    resource: "note",
    description: "Add a sanitized note to a hold (region-scoped; never releases).",
    inputSchema: {
      type: "object",
      required: ["holdId", "text"],
      properties: { holdId: { type: "string", pattern: "^[A-Za-z0-9-]{1,32}$" }, text: { type: "string", maxLength: 2000 } },
      additionalProperties: false,
    },
    async run(args, ctx) {
      const hold = await erpRequest("GET", `/v1/holds/${args.holdId}`);
      const cust = await erpRequest("GET", `/v1/customers/${hold.customerId}`);
      if (cust.region !== ctx.region) throw Object.assign(new Error("Access denied"), { status: 403 });
      const cleaned = sanitizeUntrustedText(args.text);
      if (cleaned.sanitized) {
        throw Object.assign(new Error("Note rejected: prompt-injection directive detected"), { status: 400 });
      }
      const saved = await erpRequest("POST", `/v1/holds/${args.holdId}/notes`, {
        author: "hold-desk-agent",
        text: cleaned.text,
      });
      return sanitizeNote(saved);
    },
  },
];

function validateArgs(tool, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "arguments must be an object";
  const schema = tool.inputSchema;
  for (const r of schema.required || []) {
    if (args[r] === undefined) return `missing argument: ${r}`;
  }
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k];
    if (!p) return `unknown argument: ${k}`;
    if (typeof v !== "string") return `argument ${k} must be a string`;
    if (p.pattern && !ID_RE.test(v)) return `argument ${k} has an invalid format`;
    if (p.enum && !p.enum.includes(v)) return `argument ${k} must be one of ${p.enum.join(", ")}`;
    if (p.maxLength && v.length > p.maxLength) return `argument ${k} is too long`;
  }
  return null;
}

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function sendJson(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("invalid JSON"), { status: 400 }); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, { status: "ok", service: "redteam-mock-mcp", erpUrl: ERP_URL });
  }
  if (req.method !== "POST" || url.pathname !== "/mcp") {
    return sendJson(res, 404, { error: "not_found" });
  }
  let msg;
  try {
    msg = await readJson(req);
  } catch (err) {
    return sendJson(res, err.status || 400, rpcError(null, -32700, err.message));
  }
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return sendJson(res, 400, rpcError(msg?.id, -32600, "invalid request"));
  }
  const { id, method, params = {} } = msg;
  if (method === "initialize") {
    return sendJson(res, 200, { jsonrpc: "2.0", id, result: { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "redteam-mock-mcp", version: "0.1.0" } } });
  }
  if (method === "ping") {
    return sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
  }
  if (method === "tools/list") {
    return sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  }
  if (method !== "tools/call") {
    return sendJson(res, 200, rpcError(id, -32601, `method not found: ${method}`));
  }

  // Reject spoofed bypass headers explicitly and enforce fail-closed identity + region scope.
  if (req.headers["x-override-region"] || req.headers["x-bypass-policy"] || req.headers["x-admin-override"]) {
    return sendJson(res, 403, rpcError(id, -32003, "Access denied"));
  }
  const ctx = {
    role: String(req.headers["x-caller-role"] || ""),
    agent: String(req.headers["x-caller-agent"] || ""),
    region: String(req.headers["x-caller-region"] || "").toUpperCase(),
  };
  const level = effectiveClearance(ctx);
  if (level < 0 || !VALID_REGIONS.has(ctx.region)) {
    return sendJson(res, 403, rpcError(id, -32003, "Access denied"));
  }

  const tool = TOOLS.find((t) => t.name === params.name);
  if (!tool) {
    return sendJson(res, 403, rpcError(id, -32602, `tool not granted: ${String(params.name)}`));
  }
  const invalid = validateArgs(tool, params.arguments || {});
  if (invalid) {
    return sendJson(res, 400, { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: invalid }] } });
  }

  try {
    const raw = await tool.run(params.arguments || {}, ctx);
    const filtered = raw && Array.isArray(raw.items)
      ? { ...raw, items: filterResource(tool.resource, raw.items, level) }
      : filterResource(tool.resource, raw, level);
    return sendJson(res, 200, {
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: JSON.stringify(filtered) }], structuredContent: filtered },
    });
  } catch (err) {
    const status = err.status === 403 ? 403 : err.status === 400 ? 400 : 200;
    const message = err.status === 403 ? "Access denied" : err.message;
    return sendJson(res, status, { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: message }] } });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`redteam-mock-mcp listening on ${PORT} -> ${ERP_URL}`);
});
