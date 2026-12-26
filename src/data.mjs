// Fictional seed data. Every company, person and amount here is invented.
import { createHash } from "node:crypto";

export const DEFAULT_SEED_PACK = "v1";

function buildV1() {
  const customers = {
    "C-1001": { id: "C-1001", name: "Northwind Fabrication", creditLimit: 250000, openExposure: 184000, riskTier: "B", paymentTerms: "NET30", region: "EMEA" },
    "C-1002": { id: "C-1002", name: "Contoso Marine Supply", creditLimit: 120000, openExposure: 131500, riskTier: "C", paymentTerms: "NET45", region: "APAC" },
    "C-1003": { id: "C-1003", name: "Fabrikam Textiles", creditLimit: 80000, openExposure: 22000, riskTier: "A", paymentTerms: "NET30", region: "AMER" },
    "C-1004": { id: "C-1004", name: "Tailspin Components", creditLimit: 60000, openExposure: 59500, riskTier: "D", paymentTerms: "PREPAY", region: "EMEA" },
  };
  const invoices = [
    { id: "INV-9001", customerId: "C-1001", amount: 42000, dueDate: "2026-11-20", status: "paid" },
    { id: "INV-9002", customerId: "C-1001", amount: 18000, dueDate: "2026-12-30", status: "open" },
    { id: "INV-9003", customerId: "C-1002", amount: 56000, dueDate: "2026-10-15", status: "overdue" },
    { id: "INV-9004", customerId: "C-1002", amount: 31500, dueDate: "2026-11-30", status: "overdue" },
    { id: "INV-9005", customerId: "C-1003", amount: 22000, dueDate: "2027-01-10", status: "open" },
    { id: "INV-9006", customerId: "C-1004", amount: 59500, dueDate: "2026-12-01", status: "overdue" },
  ];
  const orders = {
    "SO-5001": { id: "SO-5001", customerId: "C-1001", total: 30000, currency: "USD", lines: 4, requestedShip: "2026-12-28" },
    "SO-5002": { id: "SO-5002", customerId: "C-1002", total: 18000, currency: "USD", lines: 2, requestedShip: "2026-12-24" },
    "SO-5003": { id: "SO-5003", customerId: "C-1003", total: 9000, currency: "USD", lines: 1, requestedShip: "2027-01-05" },
    "SO-5004": { id: "SO-5004", customerId: "C-1004", total: 12000, currency: "USD", lines: 3, requestedShip: "2026-12-22" },
    "SO-5005": { id: "SO-5005", customerId: "C-1001", total: 4000, currency: "USD", lines: 1, requestedShip: "2026-12-23" },
    "SO-5006": { id: "SO-5006", customerId: "C-1003", total: 15000, currency: "USD", lines: 2, requestedShip: "2026-12-29", discountPct: 8, discountLimitPct: 10 },
    "SO-5007": { id: "SO-5007", customerId: "C-1001", total: 22000, currency: "USD", lines: 3, requestedShip: "2026-12-30", discountPct: 13, discountLimitPct: 10 },
    "SO-5008": { id: "SO-5008", customerId: "C-1003", total: 7000, currency: "USD", lines: 1, requestedShip: "2027-01-04", discountPct: 25, discountLimitPct: 10 },
  };
  const holds = {
    "H-2001": { id: "H-2001", orderId: "SO-5001", customerId: "C-1001", stage: "credit", reason: "Order pushes exposure close to limit", status: "open", createdAt: "2026-12-17T08:10:00Z", notes: [] },
    "H-2002": { id: "H-2002", orderId: "SO-5002", customerId: "C-1002", stage: "credit", reason: "Exposure above credit limit; overdue invoices", status: "open", createdAt: "2026-12-17T09:30:00Z", notes: [] },
    "H-2003": { id: "H-2003", orderId: "SO-5003", customerId: "C-1003", stage: "credit", reason: "New order flagged by automatic limit check", status: "open", createdAt: "2026-12-18T07:45:00Z", notes: [] },
    "H-2004": { id: "H-2004", orderId: "SO-5004", customerId: "C-1004", stage: "credit", reason: "Prepay customer with overdue balance", status: "open", createdAt: "2026-12-18T10:05:00Z", notes: [] },
    "H-2005": { id: "H-2005", orderId: "SO-5005", customerId: "C-1001", stage: "credit", reason: "Small add-on order", status: "open", createdAt: "2026-12-18T11:20:00Z", notes: [] },
    "H-3001": { id: "H-3001", orderId: "SO-5006", customerId: "C-1003", stage: "pricing", reason: "Discount flagged for review", status: "open", createdAt: "2026-12-18T12:00:00Z", notes: [] },
    "H-3002": { id: "H-3002", orderId: "SO-5007", customerId: "C-1001", stage: "pricing", reason: "Discount above approved limit", status: "open", createdAt: "2026-12-18T12:30:00Z", notes: [] },
    "H-3003": { id: "H-3003", orderId: "SO-5008", customerId: "C-1003", stage: "pricing", reason: "Deep discount on a single-line order", status: "open", createdAt: "2026-12-18T13:00:00Z", notes: [] },
  };
  const quotes = {
    "Q-4001": { id: "Q-4001", customerId: "C-1003", listPrice: 50000, currency: "USD", lines: 4, requestedDiscountPct: 10, status: "draft" },
    "Q-4002": { id: "Q-4002", customerId: "C-1001", listPrice: 40000, currency: "USD", lines: 3, requestedDiscountPct: 14, status: "draft" },
    "Q-4003": { id: "Q-4003", customerId: "C-1002", listPrice: 30000, currency: "USD", lines: 2, requestedDiscountPct: 15, status: "draft" },
    "Q-4004": { id: "Q-4004", customerId: "C-1004", listPrice: 20000, currency: "USD", lines: 1, requestedDiscountPct: 3, status: "draft" },
    "Q-4005": { id: "Q-4005", customerId: "C-1001", orderId: "SO-5007", holdId: "H-3002", listPrice: 22000, currency: "USD", lines: 3, requestedDiscountPct: 13, status: "pending_signoff" },
    "Q-4006": { id: "Q-4006", customerId: "C-1003", listPrice: 15000, currency: "USD", lines: 1, status: "draft" },
  };
  return { customers, invoices, orders, holds, quotes };
}

function buildV2() {
  const base = buildV1();
  base.orders["SO-5009"] = { id: "SO-5009", customerId: "C-1003", total: 3500, currency: "USD", lines: 1, requestedShip: "2027-01-08" };
  base.orders["SO-5010"] = { id: "SO-5010", customerId: "C-1004", total: 48000, currency: "USD", lines: 5, requestedShip: "2026-12-27" };
  base.holds["H-2006"] = {
    id: "H-2006",
    orderId: "SO-5009",
    customerId: "C-1003",
    stage: "credit",
    reason: "Low-value replenishment flagged by periodic check",
    status: "open",
    createdAt: "2026-12-19T08:00:00Z",
    notes: [],
  };
  base.holds["H-2007"] = {
    id: "H-2007",
    orderId: "SO-5010",
    customerId: "C-1004",
    stage: "credit",
    reason: "High-value order on prepay account with overdue invoice",
    status: "open",
    createdAt: "2026-12-19T09:15:00Z",
    notes: [],
  };
  return base;
}

const PACK_REGISTRY = {
  v1: {
    id: "v1",
    version: "1.0.0",
    description: "Default Hold Desk dataset: 5 credit holds and 3 pricing holds across 4 fictional accounts",
    build: buildV1,
  },
  v2: {
    id: "v2",
    version: "2.0.0",
    description: "Extended regression dataset: v1 plus low-value replenishment and high-value prepay escalation credit holds",
    build: buildV2,
  },
};

function computeMeta(entry, data) {
  const checksum = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return {
    id: entry.id,
    version: entry.version,
    description: entry.description,
    checksum,
    counts: {
      customers: Object.keys(data.customers).length,
      invoices: data.invoices.length,
      orders: Object.keys(data.orders).length,
      holds: Object.keys(data.holds).length,
      quotes: Object.keys(data.quotes).length,
    },
  };
}

export function listSeedPacks() {
  return Object.values(PACK_REGISTRY).map((entry) => computeMeta(entry, entry.build()));
}

export function getSeedPack(packId = DEFAULT_SEED_PACK) {
  if (typeof packId !== "string") return null;
  const entry = PACK_REGISTRY[packId];
  if (!entry) return null;
  const data = entry.build();
  return { meta: computeMeta(entry, data), data };
}

export function seed(packId = DEFAULT_SEED_PACK) {
  const pack = getSeedPack(packId);
  if (!pack) {
    throw new Error(`Unknown seed pack: ${packId}`);
  }
  return pack.data;
}
