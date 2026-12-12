import assert from "node:assert/strict";
import test from "node:test";

import { buildBurnedAreaTimeline } from "../lib/progressive-burned-area.ts";

const firedAt = "2026-03-01T10:00:00Z";
const acquiredAt = "2026-03-01T10:30:00Z";
const finalAt = "2026-03-01T12:00:00Z";
const square = [[43, 4], [44, 4], [44, 5], [43, 5], [43, 4]];
const area = { firedAt, finalAt, polygons: [square] };
const alert = {
  id: "first", acquiredAt, source: "NASA FIRMS", sensorId: "MODIS_NRT",
  latitude: 43.5, longitude: 4.5, resolutionMeters: 1000,
};

test("a historical view never leaks observations or boundaries from the future", () => {
  for (const time of ["invalid", "2026-03-01T09:00:00Z", firedAt]) {
    assert.deepEqual(buildBurnedAreaTimeline([area], [alert], time), []);
  }
  const [partial] = buildBurnedAreaTimeline([area], [alert], acquiredAt);
  assert.equal(partial.state, "progressive");
  assert.notDeepEqual(partial.polygons, area.polygons);
  const [official] = buildBurnedAreaTimeline([area], [], finalAt);
  assert.equal(official.state, "official");
  assert.equal(official.polygons, area.polygons);
});

test("repeated observations count once, separate sensors retain their counts", () => {
  const inputs = [
    { ...alert, latitude: NaN }, alert, { ...alert },
    { ...alert, id: "second", sensorId: "VIIRS_SNPP_NRT" },
    { ...alert, id: "outside", latitude: 0 },
    { ...alert, id: "future", acquiredAt: finalAt },
    { ...alert, id: "early", acquiredAt: "2026-03-01T09:00:00Z" },
  ];
  const [result] = buildBurnedAreaTimeline([area], inputs, acquiredAt);
  assert.equal(result.detectionCount, 2);
  assert.equal(result.polygons.length, 1);
});

test("large official rings and malformed resolutions still yield finite closed footprints", () => {
  const points = square.flatMap((point) => Array(40000).fill(point));
  const [result] = buildBurnedAreaTimeline(
    [{ ...area, polygons: [points] }], [{ ...alert, resolutionMeters: NaN }], acquiredAt,
  );
  const [ring] = result.polygons;
  assert.ok(ring.flat().every(Number.isFinite));
  assert.deepEqual(ring[0], ring.at(-1));
  assert.notDeepEqual(ring[0], ring[1]);
});
