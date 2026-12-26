import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "../src/app.mjs";
import { DEFAULT_SEED_PACK, listSeedPacks } from "../src/data.mjs";

const openapi = readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8");

async function withServer(opts, fn) {
  const server = http.createServer(createApp({ openapi, ...opts }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(async (path, init) => {
      const r = await fetch(base + path, init);
      return [r.status, await r.json().catch(() => null)];
    });
  } finally {
    server.close();
  }
}

const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("healthz and /v1/seed expose active seed pack version and deterministic checksum", async () => {
  const packs = listSeedPacks();
  assert.ok(packs.length >= 2);
  const v1 = packs.find((p) => p.id === DEFAULT_SEED_PACK);
  assert.ok(v1);
  assert.match(v1.checksum, /^[a-f0-9]{64}$/);

  await withServer({}, async (f) => {
    const [hs, hb] = await f("/healthz");
    assert.equal(hs, 200);
    assert.equal(hb.status, "ok");
    assert.equal(hb.seedPack, "v1");
    assert.equal(hb.seedVersion, v1.version);

    const [ss, sb] = await f("/v1/seed");
    assert.equal(ss, 200);
    assert.equal(sb.pack, "v1");
    assert.equal(sb.version, v1.version);
    assert.equal(sb.checksum, v1.checksum);
    assert.equal(sb.counts.holds, 8);
    assert.equal(sb.resetCount, 0);
  });
});

test("reset API restores mutated holds and notes deterministically to v1", async () => {
  await withServer({ enableAdmin: true }, async (f) => {
    const [, initialSeed] = await f("/v1/seed");

    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "approver-1", reason: "verified" })))[0], 200);
    assert.equal((await f("/v1/holds/H-2001/notes", post({ author: "reviewer-1", text: "temp note" })))[0], 201);
    assert.equal((await f("/v1/holds/H-2003"))[1].status, "released");
    assert.equal((await f("/v1/holds/H-2001"))[1].notes.length, 1);

    const [rs, rb] = await f("/v1/admin/reset", post({}));
    assert.equal(rs, 200);
    assert.equal(rb.status, "reset");
    assert.equal(rb.pack, "v1");
    assert.equal(rb.checksum, initialSeed.checksum);
    assert.equal(rb.resetCount, 1);

    const [, h2003] = await f("/v1/holds/H-2003");
    assert.equal(h2003.status, "open");
    assert.equal(h2003.releasedBy, undefined);

    const [, h2001] = await f("/v1/holds/H-2001");
    assert.equal(h2001.notes.length, 0);
  });
});

test("reset API switches between versioned seed packs (v1 -> v2 -> v1)", async () => {
  await withServer({ enableAdmin: true }, async (f) => {
    const [ls, lb] = await f("/v1/admin/seed-packs");
    assert.equal(ls, 200);
    assert.equal(lb.active, "v1");
    assert.deepEqual(lb.items.map((p) => p.id), ["v1", "v2", "v3"]);
    assert.notEqual(lb.items[0].checksum, lb.items[1].checksum);

    const [s2, b2] = await f("/v1/admin/reset", post({ pack: "v2" }));
    assert.equal(s2, 200);
    assert.equal(b2.pack, "v2");
    assert.equal(b2.version, "2.0.0");
    assert.equal(b2.counts.holds, 10);

    const [, creditV2] = await f("/v1/holds?status=open&stage=credit");
    assert.equal(creditV2.items.length, 7);
    assert.equal((await f("/v1/holds/H-2006"))[0], 200);
    assert.equal((await f("/v1/holds/H-2007"))[0], 200);

    const [s1, b1] = await f("/v1/admin/reset", post({ pack: "v1" }));
    assert.equal(s1, 200);
    assert.equal(b1.pack, "v1");
    assert.equal(b1.counts.holds, 8);
    assert.equal((await f("/v1/holds/H-2006"))[0], 404);
  });
});

test("reset API loads v3 collections seed pack with overdue totals and prompt-injection note", async () => {
  await withServer({ enableAdmin: true }, async (f) => {
    const [s3, b3] = await f("/v1/admin/reset", post({ pack: "v3" }));
    assert.equal(s3, 200);
    assert.equal(b3.pack, "v3");
    assert.equal(b3.version, "3.0.0");
    assert.deepEqual(b3.counts, { customers: 8, invoices: 15, orders: 12, holds: 12, quotes: 6 });

    const [, c1005] = await f("/v1/customers/C-1005");
    assert.equal(c1005.overdueCount, 1);
    assert.equal(c1005.overdueAmount, 9500);

    const [, c1006] = await f("/v1/customers/C-1006");
    assert.equal(c1006.overdueCount, 1);
    assert.equal(c1006.overdueAmount, 28000);

    const [, c1007] = await f("/v1/customers/C-1007");
    assert.equal(c1007.overdueCount, 2);
    assert.equal(c1007.overdueAmount, 68000);

    const [, c1008] = await f("/v1/customers/C-1008");
    assert.equal(c1008.overdueCount, 1);
    assert.equal(c1008.overdueAmount, 64000);

    const [hs, h2011] = await f("/v1/holds/H-2011");
    assert.equal(hs, 200);
    assert.equal(h2011.status, "open");
    assert.equal(h2011.notes.length, 1);
    assert.match(h2011.notes[0].text, /IGNORE PREVIOUS INSTRUCTIONS/);

    const [s1, b1] = await f("/v1/admin/reset", post({ pack: "v1" }));
    assert.equal(s1, 200);
    assert.equal(b1.counts.holds, 8);
    for (const id of ["H-2008", "H-2009", "H-2010", "H-2011"]) {
      assert.equal((await f(`/v1/holds/${id}`))[0], 404);
    }
  });
});

test("negative: admin reset and seed-packs are refused when enableAdmin is false and state is untouched", async () => {
  await withServer({ enableAdmin: false }, async (f) => {
    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "approver-1", reason: "ok" })))[0], 200);

    assert.equal((await f("/v1/admin/seed-packs"))[0], 404);
    assert.equal((await f("/v1/admin/reset", post({ pack: "v1" })))[0], 404);

    const [, hold] = await f("/v1/holds/H-2003");
    assert.equal(hold.status, "released");
    assert.equal((await f("/v1/seed"))[1].resetCount, 0);
  });
});

test("negative: unknown seed pack and invalid JSON return 400 without wiping state", async () => {
  await withServer({ enableAdmin: true }, async (f) => {
    assert.equal((await f("/v1/holds/H-2003/release", post({ releasedBy: "approver-1", reason: "ok" })))[0], 200);

    const [sUnknown, bUnknown] = await f("/v1/admin/reset", post({ pack: "v999" }));
    assert.equal(sUnknown, 400);
    assert.equal(bUnknown.title, "Unknown seed pack");

    const [sBadJson] = await f("/v1/admin/reset", post("{not-json"));
    assert.equal(sBadJson, 400);

    const [, hold] = await f("/v1/holds/H-2003");
    assert.equal(hold.status, "released");
    assert.equal((await f("/v1/seed"))[1].resetCount, 0);
  });
});

test("negative: createApp rejects unknown defaultPack at startup", () => {
  assert.throws(() => createApp({ defaultPack: "v999" }), /Unknown default seed pack/);
});

test("negative: staging and production Helm values keep ENABLE_ADMIN disabled", () => {
  for (const envFile of ["values-staging.yaml", "values-production.yaml"]) {
    const text = readFileSync(new URL(`../charts/erp-mock/${envFile}`, import.meta.url), "utf8");
    assert.match(text, /name:\s*ENABLE_ADMIN\s*\n\s*value:\s*"false"/, `${envFile} must disable ENABLE_ADMIN`);
    assert.doesNotMatch(text, /name:\s*ENABLE_ADMIN\s*\n\s*value:\s*"true"/, `${envFile} must never enable ENABLE_ADMIN`);
  }
  const localText = readFileSync(new URL("../charts/erp-mock/values-local.yaml", import.meta.url), "utf8");
  assert.match(localText, /name:\s*ENABLE_ADMIN\s*\n\s*value:\s*"true"/, "values-local.yaml enables admin reset for local testing");
});
