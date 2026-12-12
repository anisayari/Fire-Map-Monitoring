import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_REFRESH_PREFERENCES,
  readRefreshPreferences,
  RefreshRequest,
  checkDashboard,
  checkAircraft,
} from "../lib/dashboard-refresh.ts";

test("saved timers accept only values offered by the settings panel", () => {
  for (const invalid of [null, 8, [], "bad"]) {
    assert.deepEqual(readRefreshPreferences(invalid), DEFAULT_REFRESH_PREFERENCES);
  }
  assert.deepEqual(readRefreshPreferences({
    "nasa-viirs": "never",
    "sentinel-2": 0.001,
    "adsb-aircraft": 1,
    "meteosat-frp": 0,
    "effis-burned-history": -3,
    unexpected: 1,
  }), { ...DEFAULT_REFRESH_PREFERENCES, "adsb-aircraft": 1, "meteosat-frp": 0 });
});

function capture(events) {
  return {
    apply: (data) => events.push(data),
    failed: () => events.push("failed"),
    settled: () => events.push("settled"),
  };
}

test("a country change supersedes pending updates, even when decoding ignores abort", async () => {
  const request = new RefreshRequest();
  const events = [];
  const original = Promise.withResolvers();
  let originalSignal;
  const pending = request.run((signal) => {
    originalSignal = signal;
    return original.promise;
  }, capture(events));

  let duplicates = 0;
  await request.run(async () => ++duplicates, capture(events));
  assert.equal(duplicates, 0);

  const fresh = Promise.withResolvers();
  const replacement = request.run(() => fresh.promise, capture(events), true);
  assert.equal(originalSignal.aborted, true);
  original.resolve("FR");
  await pending;
  assert.deepEqual(events, []); // old completion must not clear the loading indicator
  fresh.resolve("ES");
  await replacement;
  assert.deepEqual(events, ["ES", "settled"]);
});

test("cancelled errors are silent and a failed refresh can be retried", async () => {
  const request = new RefreshRequest();
  const events = [];
  const stale = Promise.withResolvers();
  const pending = request.run(() => stale.promise, capture(events));
  request.cancel();
  stale.reject(new Error("aborted"));
  await pending;
  assert.deepEqual(events, []);

  await request.run(async () => { throw new Error("offline"); }, capture(events));
  await request.run(async () => "updated", capture(events));
  assert.deepEqual(events, ["failed", "settled", "updated", "settled"]);
});

const generatedAt = "2026-03-01T10:00:00Z";
const alert = { id: "a", countryCode: "FR", latitude: 46, longitude: 2, acquiredAt: generatedAt };
const payload = {
  region: { code: "FR", center: [46, 2], zoom: 6, bbox: [-5, 41, 9, 51] },
  generatedAt,
  period: { range: 1, start: "2026-02-28T10:00:00Z", end: generatedAt },
  sources: [{ id: "nasa-viirs", state: "ready" }],
  alertFeed: { state: "ready" },
  layers: [{ id: "sat", kind: "viirs", defaultOpacity: 1, frames: [{ acquiredAt: generatedAt }] }],
  alerts: [alert],
};

test("a malformed or mismatched response cannot replace the map", () => {
  assert.equal(checkDashboard(payload, "FR", 1), payload);
  assert.throws(() => checkDashboard(payload, "ES", 1));
  assert.throws(() => checkDashboard(payload, "FR", 7));
  for (const invalid of [
    null, {}, { ...payload, sources: [null] }, { ...payload, alertFeed: {} },
    { ...payload, region: { ...payload.region, center: [91, 2] } },
    { ...payload, layers: [{ ...payload.layers[0], frames: [{ acquiredAt: "bad" }] }] },
    { ...payload, alerts: [{ ...alert, latitude: null }] },
    { ...payload, alerts: [{ ...alert, countryCode: "ES" }] },
    { ...payload, alerts: [{ ...alert, acquiredAt: "bad" }] },
  ]) assert.throws(() => checkDashboard(invalid, "FR", 1), /Invalid dashboard/);
});

test("aircraft and trail points must have usable positions", () => {
  const plane = { id: "air", latitude: 46, longitude: 2, updatedAt: generatedAt, track: [] };
  const flight = {
    generatedAt, countryCode: "FR", state: "ready", aircraft: [plane],
    source: { id: "adsb-aircraft", state: "ready" },
  };
  assert.equal(checkAircraft(flight, "FR"), flight);
  assert.throws(() => checkAircraft(flight, "ES"));
  for (const bad of [{ longitude: 195 }, { updatedAt: "?" }, { track: [null] }]) {
    assert.throws(() => checkAircraft({ ...flight, aircraft: [{ ...plane, ...bad }] }, "FR"));
  }
});
