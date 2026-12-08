import test from "node:test";
import assert from "node:assert/strict";
import { calculatePubgmQuote, pubgmSeasonMultiplier } from "../lib/pubgm-pricing.mjs";
import { DEVELOPMENT_SUPABASE_URL, isDevelopmentSupabaseUrl } from "../lib/dev-supabase.mjs";

const seasonEnd = new Date(Date.now() + 60 * 86400000).toISOString();
const pricing = {
  rank_base_per_tier: 10,
  peak_base_per_100: 5,
  rank_season_end: seasonEnd,
  peak_season_end: seasonEnd,
  season_multipliers: { over30: 1, "15to30": 1.1, "7to14": 1.25, "6to5": 1.4 }
};

test("development DB allowlist accepts only the configured dev origin", () => {
  assert.equal(isDevelopmentSupabaseUrl(DEVELOPMENT_SUPABASE_URL), true);
  assert.equal(isDevelopmentSupabaseUrl("https://example.supabase.co"), false);
  assert.equal(isDevelopmentSupabaseUrl(undefined), false);
  assert.equal(isDevelopmentSupabaseUrl(""), false);
});

test("rank and peak estimates use configured bases and server-side rules", () => {
  const rank = calculatePubgmQuote("rank", { currentRank: "熱血青銅", currentSubtier: "V", targetRank: "熱血青銅", targetSubtier: "IV" }, pricing);
  assert.equal(rank.units, 1);
  assert.equal(rank.price, 10);
  assert.match(rank.description, /熱血青銅 V/);

  const peak = calculatePubgmQuote("peak", { currentPoints: 1000, targetPoints: 1051 }, pricing);
  assert.equal(peak.units, 1);
  assert.equal(peak.price, 5);
  assert.equal(peak.packageName, "1000 → 1051 分");
});

test("invalid targets and season-end orders are rejected", () => {
  assert.throws(() => calculatePubgmQuote("rank", { currentRank: "熱血青銅", currentSubtier: "V", targetRank: "熱血青銅", targetSubtier: "V" }, pricing));
  assert.throws(() => calculatePubgmQuote("peak", { currentPoints: 1000.5, targetPoints: 900 }, pricing));
  assert.throws(() => pubgmSeasonMultiplier(new Date(Date.now() + 4 * 86400000).toISOString(), pricing.season_multipliers), /不足 5 天/);
});

test("create-order quote action reads only pricing and needs no order form fields", async () => {
  process.env.SUPABASE_URL = DEVELOPMENT_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-only-placeholder";
  process.env.VERCEL_ENV = "preview";
  const { default: handler } = await import("../api/create-order.js");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify([pricing]), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const response = {
      statusCode: 0, body: null, headers: {},
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      setHeader(key, value) { this.headers[key] = value; }
    };
    await handler({ method: "POST", body: { action: "quote", boostType: "rank", boost: { currentRank: "熱血青銅", currentSubtier: "V", targetRank: "熱血青銅", targetSubtier: "IV" } }, headers: {} }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.price, 10);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.VERCEL_ENV;
  }
});

test("PUBGM submission stores the server-validated target while keeping payment at zero", async () => {
  process.env.SUPABASE_URL = DEVELOPMENT_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-only-placeholder";
  process.env.VERCEL_ENV = "preview";
  process.env.DISCORD_WEBHOOK_URL = "";
  process.env.ADMIN_PUSH_URL = "";
  process.env.ADMIN_PUSH_API_SECRET = "";
  const { default: handler } = await import("../api/create-order.js");
  const originalFetch = globalThis.fetch;
  const requests = [];
  const reply = [
    [{ service: "PUBGM 排位上分", package: "每級段位差距", price: 10 }],
    [pricing],
    [{ order_number: "TEST-SYNTHETIC", price: 0 }]
  ];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    const data = reply.shift();
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const response = {
      statusCode: 0, body: null, headers: {},
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
      setHeader(key, value) { this.headers[key] = value; }
    };
    await handler({
      method: "POST",
      headers: {},
      body: {
        name: "Synthetic Customer",
        contactType: "Discord",
        contact: "synthetic-contact",
        customerDiscordId: "11111111111111111",
        service: "PUBGM 排位上分｜每級段位差距 HKD $10",
        details: "synthetic order note",
        boost: { currentRank: "熱血青銅", currentSubtier: "V", targetRank: "熱血青銅", targetSubtier: "IV" }
      }
    }, response);
    const inserted = JSON.parse(requests[2].options.body);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.order_type, "pubgm_boost");
    assert.equal(response.body.price, 0);
    assert.match(inserted.package, /熱血青銅 V/);
    assert.match(inserted.details, /synthetic order note/);
    assert.equal(requests.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_URL", "VERCEL_ENV", "DISCORD_WEBHOOK_URL", "ADMIN_PUSH_URL", "ADMIN_PUSH_API_SECRET"]) delete process.env[key];
  }
});
