import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "../src/app.mjs";
import { createTelemetry } from "../src/telemetry.mjs";

const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");

async function withServer(opts, fn) {
  const server = http.createServer(createApp({ openapi, ...opts }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(async (path, init) => { const r = await fetch(base + path, init); return [r.status, await r.json().catch(() => null)]; }); }
  finally { server.close(); }
}
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("lists open credit holds", async () => {
  await withServer({}, async (f) => {
    const [s, b] = await f("/v1/holds?status=open&stage=credit");
    assert.equal(s, 200);
    assert.equal(b.items.length, 5);
  });
});
test("lists pricing holds separately; orders carry discount fields", async () => {
  await withServer({}, async (f) => {
    const [, b] = await f("/v1/holds?status=open&stage=pricing");
    assert.equal(b.items.length, 3);
    const [, o] = await f("/v1/orders/SO-5007");
    assert.equal(o.discountPct, 13);
    assert.equal(o.discountLimitPct, 10);
  });
});
test("customer includes overdue totals", async () => {
  await withServer({}, async (f) => {
    const [, b] = await f("/v1/customers/C-1002");
    assert.equal(b.overdueCount, 2);
    assert.equal(b.overdueAmount, 87500);
  });
});
test("release needs a reason and works once", async () => {
  await withServer({}, async (f) => {
    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "a" })))[0], 400);
    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "a", reason: "ok" })))[0], 200);
    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "a", reason: "ok" })))[0], 409);
  });
});
test("notes are stored", async () => {
  await withServer({}, async (f) => {
    assert.equal((await f("/v1/holds/H-2001/notes", post({ author: "agent", text: "hi" })))[0], 201);
    assert.equal((await f("/v1/holds/H-2001"))[1].notes.length, 1);
  });
});
test("unknown ids return 404; admin reset is off by default", async () => {
  await withServer({}, async (f) => {
    assert.equal((await f("/v1/holds/nope"))[0], 404);
    assert.equal((await f("/v1/admin/reset", post({})))[0], 404);
  });
  await withServer({ enableAdmin: true }, async (f) => {
    assert.equal((await f("/v1/admin/reset", post({})))[0], 200);
  });
});
test("every openapi path+method is served", async () => {
  const paths = [...openapi.matchAll(/^  (\/\S+):$/gm)].map((m) => m[1]);
  assert.ok(paths.length >= 10);
  await withServer({}, async (f) => {
    for (const p of paths) {
      const url = p.replace("{id}", p.startsWith("/v1/orders") ? "SO-5001" : p.startsWith("/v1/customers") ? "C-1001" : p.startsWith("/v1/quotes") ? "Q-4001" : "H-2001");
      if (p.endsWith("/notes") || p.endsWith("/release") || p.startsWith("/v1/admin/")) continue;
      assert.equal((await f(url))[0], 200, url);
    }
  });
  await withServer({ enableAdmin: true }, async (f) => {
    assert.equal((await f("/v1/admin/seed-packs"))[0], 200);
    assert.equal((await f("/v1/admin/reset", post({})))[0], 200);
  });
});
test("lists and filters quotes and returns quote details", async () => {
  await withServer({}, async (f) => {
    const [allStatus, all] = await f("/v1/quotes");
    assert.equal(allStatus, 200);
    assert.equal(all.items.length, 6);

    const [, pending] = await f("/v1/quotes?status=pending_signoff");
    assert.deepEqual(pending.items.map((q) => q.id), ["Q-4005"]);

    const [, custQuotes] = await f("/v1/quotes?customerId=C-1003");
    assert.equal(custQuotes.items.length, 2);

    const [q1Status, q1] = await f("/v1/quotes/Q-4001");
    assert.equal(q1Status, 200);
    assert.equal(q1.listPrice, 50000);
    assert.equal(q1.requestedDiscountPct, 10);
    assert.equal(q1.holdId, undefined);

    const [q5Status, q5] = await f("/v1/quotes/Q-4005");
    assert.equal(q5Status, 200);
    assert.equal(q5.holdId, "H-3002");
    assert.equal(q5.orderId, "SO-5007");

    assert.equal((await f("/v1/quotes/nope"))[0], 404);

    const [, seedInfo] = await f("/v1/seed");
    assert.equal(seedInfo.counts.quotes, 6);
  });
});
test("each request emits a server span named by route and joined to the caller's trace", async () => {
  const posts = [];
  const telemetry = createTelemetry({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318", OTEL_SERVICE_NAME: "erp-mock", OTEL_RESOURCE_ATTRIBUTES: "org.repo=release-erp-mock" },
    fetchImpl: async (u, i) => { posts.push(JSON.parse(i.body)); return { ok: true }; } });
  const server = http.createServer(createApp({ openapi, telemetry }));
  await new Promise((r) => server.listen(0, r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    await fetch(base + "/v1/holds/H-2001", { headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` } });
    await fetch(base + "/v1/holds/nope");
    await telemetry.flush();
    const spans = posts[0].resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans[0].name, "GET /v1/holds/:id");
    assert.equal(spans[0].traceId, traceId);
    assert.equal(spans[0].parentSpanId, "00f067aa0ba902b7");
    assert.equal(spans[0].kind, 2);
    assert.equal(spans.length, 2);
  } finally { server.close(); }
});
