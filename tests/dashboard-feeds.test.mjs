import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { getCountry } from "../lib/countries.ts";
import { checkDashboard } from "../lib/dashboard-refresh.ts";

// Resolve the application's aliases without a Next server. Only FIRMS and
// country filtering run their real code, with all fetch calls intercepted.
const stubs = {
  "server-only": "export {};",
  "@/lib/server/earth-engine": [
    "export const hasEarthEngineConfiguration = () => false;",
    "export const getEarthEngineLayers = () => ({ready:false, layers:[]});",
  ].join("\n"),
  "@/lib/server/fire-risk": "export const getMeteosatFireRiskLayer = () => ({ready:false});",
  "@/lib/server/meteosat": "export const getMeteosatLayer = () => ({ready:false});",
  "@/lib/server/nasa-gibs": "export const getNasaGibsLayer = days => ({ready:days === 7});",
  "@/lib/server/pyro-sdis": "export const getPyroSdisDataset = () => ({ready:false, datasets:[]});",
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stubs[name]) };
    }
    if (name.startsWith("@/lib/")) {
      return next(new URL(".." + name.slice(1) + ".ts", import.meta.url).href, context);
    }
    return next(name, context);
  },
});
const { buildDashboardPayload } = await import("../lib/server/dashboard.ts");
hooks.deregister();

const header = "latitude,longitude,acq_date,acq_time";
function mockFeeds(t, csv) {
  const previous = process.env.NASA_FIRMS_MAP_KEY;
  if (csv) process.env.NASA_FIRMS_MAP_KEY = "offline";
  else delete process.env.NASA_FIRMS_MAP_KEY;
  const unexpected = [];
  t.after(() => {
    if (previous === undefined) delete process.env.NASA_FIRMS_MAP_KEY;
    else process.env.NASA_FIRMS_MAP_KEY = previous;
    assert.deepEqual(unexpected, []);
  });
  return t.mock.method(globalThis, "fetch", async (url) => {
    if (csv && url.startsWith("https://firms.modaps.eosdis.nasa.gov/api/area/csv/offline/")) {
      return new Response(csv(url));
    }
    if (url.startsWith("https://www.geoboundaries.org/")) {
      return Response.json({ simplifiedGeometryGeoJSON: "https://fixtures.invalid/boundary" });
    }
    if (url === "https://fixtures.invalid/boundary") {
      const ring = [[0, 46], [2, 46], [2, 48], [0, 48], [0, 46]];
      return Response.json({ features: [{ geometry: { type: "Polygon", coordinates: [ring] } }] });
    }
    unexpected.push(new URL(url).hostname);
    throw new Error("Unexpected request");
  });
}

function assertFeed(payload, state) {
  assert.equal(payload.alertFeed.state, state);
  assert.equal(payload.sources.find((source) => source.id === "nasa-viirs").state, state);
  checkDashboard(payload, payload.region.code, payload.period.range);
}

test("imagery alone must not suggest FIRMS is configured", async (t) => {
  const fetch = mockFeeds(t, null);
  const payload = await buildDashboardPayload(7, getCountry("FR"));
  assert.equal(fetch.mock.callCount(), 0);
  assertFeed(payload, "missing");
  assert.doesNotMatch(payload.modeLabel, /aucune/i);
});

test("valid empty catalogues remain available without imagery", async (t) => {
  mockFeeds(t, () => header);
  const payload = await buildDashboardPayload(1, getCountry("ES"));
  assertFeed(payload, "ready");
  assert.deepEqual(payload.alertFeed.coverage, { available: 4, total: 4 });
  assert.equal(payload.alerts.length, 0);
  assert.match(payload.alertFeed.detail, /4\/4/);
});

test("a failed service reports an outage even when all other layers fail", async (t) => {
  mockFeeds(t, () => "API not available");
  const payload = await buildDashboardPayload(1, getCountry("PT"));
  assertFeed(payload, "error");
  assert.equal(payload.mode, "offline");
});

test("one bad catalogue preserves other sensors, country filtering and deduplication", async (t) => {
  const iso = new Date(Date.now() - 120_000).toISOString();
  const time = iso.slice(11, 16).replace(":", "");
  const row = "47,1," + iso.slice(0, 10) + "," + time;
  const outside = "47,3," + iso.slice(0, 10) + "," + time;
  const fetch = mockFeeds(t, (url) => url.includes("/MODIS_NRT/")
    ? "invalid"
    : [header, row, row, outside].join("\n"));
  const [first, second] = await Promise.all([
    buildDashboardPayload(1, getCountry("FR")),
    buildDashboardPayload(1, getCountry("FR")),
  ]);
  assert.equal(fetch.mock.callCount(), 6); // four sensors and two geometry requests
  assertFeed(first, "ready");
  assert.deepEqual(first.alertFeed.coverage, { available: 3, total: 4 });
  assert.match(first.alertFeed.detail, /3\/4.*MODIS/);
  assert.deepEqual(first.alerts, second.alerts);
  assert.equal(first.alerts.length, 3);
  assert.equal(first.alertFeed.sensorCounts.MODIS_NRT, 0);
  assert.ok(first.alerts.every((alert) => alert.longitude === 1));
});

test("partial coverage is labelled and can recover before the full cache expires", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let interrupted = true;
  const fetch = mockFeeds(t, (url) => interrupted && url.includes("/MODIS_NRT/") ? "invalid" : header);
  const load = () => buildDashboardPayload(1, getCountry("IT"));
  const initial = await load();
  assertFeed(initial, "ready");
  assert.match(initial.modeLabel, /3\/4/);
  assert.match(initial.notice, /partielle/);
  interrupted = false;
  const calls = fetch.mock.callCount();
  now += 59_000;
  assert.equal((await load()).alertFeed.coverage.available, 3);
  assert.equal(fetch.mock.callCount(), calls);
  now += 2_000;
  assert.equal((await load()).alertFeed.coverage.available, 4);
  assert.ok(fetch.mock.callCount() > calls);
});
