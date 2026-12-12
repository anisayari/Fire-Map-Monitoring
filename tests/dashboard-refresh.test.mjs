import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_REFRESH_PREFERENCES,
  readRefreshPreferences,
  RefreshRequest,
  nextDetectionHistory,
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
const alert = { id: "a", fireRadiativePower: null, countryCode: "FR", latitude: 46, longitude: 2, acquiredAt: generatedAt };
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

test("a hung refresh releases the scheduler even if the request ignores abort", async (t) => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const request = new RefreshRequest(3000);
  const old = Promise.withResolvers();
  let signal;
  const events = [];
  const pending = request.run((current) => {
    signal = current;
    return old.promise;
  }, capture(events));

  t.mock.timers.tick(2999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(signal.aborted, true);
  assert.deepEqual(events, ["failed", "settled"]);
  await pending;
  await request.run(async () => "fresh", capture(events));
  old.resolve("stale");
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(3000);
  assert.deepEqual(events, ["failed", "settled", "fresh", "settled"]);
});

test("inconsistent catalogue coverage and impossible dates cannot be displayed", () => {
  for (const coverage of [{available: 0, total: 4}, {available: 5, total: 4}, {available: 2.5, total: 4}]) {
    assert.throws(() => checkDashboard({
      ...payload, alertFeed: {state: "ready", coverage},
    }, "FR", 1), /Invalid dashboard/);
  }
  assert.throws(() => checkDashboard({
    ...payload, generatedAt: "2026-02-29T10:00:00Z",
  }, "FR", 1), /Invalid dashboard/);
});

test("partial and failed catalogues preserve unread state without repeating read alerts", () => {
  const read = { ...alert, id: "read" };
  const first = nextDetectionHistory(null, { ...payload, alerts: [alert, alert, read] });
  assert.deepEqual([...first.unread], ["a", "read"]);
  first.unread.delete("read");
  const outage = nextDetectionHistory(first, {
    ...payload, alertFeed: {state: "error"}, alerts: [],
  });
  assert.equal(outage.unread.size, 0);
  assert.deepEqual([...outage.hidden], ["a"]);
  const partial = nextDetectionHistory(outage, {
    ...payload, alertFeed: {state: "ready", coverage: {available: 2, total: 4}},
    alerts: [{ ...alert, id: "b" }],
  });
  assert.deepEqual([...partial.unread], ["b"]);
  assert.deepEqual([...partial.hidden], ["a"]);
  const restored = nextDetectionHistory(partial, {
    ...payload, alerts: [alert, read, { ...alert, id: "b" }, { ...alert, id: "c" }],
  });
  assert.deepEqual([...restored.unread], ["a", "b", "c"]);
  assert.equal(restored.hidden.size, 0);
  const later = nextDetectionHistory(restored, {
    ...payload, alertFeed: {state: "ready", coverage: {available: 1, total: 4}},
    alerts: [], period: {...payload.period, start: "2026-03-02T10:00:00Z", end: "2026-03-03T10:00:00Z"},
  });
  assert.equal(later.seen.size, 0);
  assert.equal(later.hidden.size, 0);
});

test("unusable thermal measurements remain unknown without hiding other detections", () => {
  for (const power of [undefined, "unknown", -1, NaN, Infinity, {}, null, 0, 4.25]) {
    const first = Object.freeze({ ...alert, fireRadiativePower: power });
    const good = { ...alert, id: "good", fireRadiativePower: 5 };
    const data = checkDashboard({ ...payload, alerts: [first, good] }, "FR", 1);
    assert.equal(data.alerts[0].fireRadiativePower, Number.isFinite(power) && power >= 0 ? power : null);
    assert.equal(data.alerts[1], good);
    assert.equal(first.fireRadiativePower, power);
  }
});
