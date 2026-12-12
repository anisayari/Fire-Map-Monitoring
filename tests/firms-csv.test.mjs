import assert from "node:assert/strict";
import test from "node:test";
import { getCountry } from "../lib/countries.ts";
import { parseFirmsBatch } from "../lib/server/firms-csv.ts";

const sensor = { id: "VIIRS_NOAA20_NRT", label: "VIIRS NOAA-20", resolutionMeters: 375 };
const header = "latitude,longitude,acq_date,acq_time";
const parse = (csv) => parseFirmsBatch(csv, sensor, getCountry("FR"));

test("a header with no rows means zero detections, a broken feed does not", () => {
  assert.deepEqual(parse(header + "\n"), []);
  for (const invalid of [
    "", "API temporarily unavailable", "latitude,longitude\n47,1",
    header + "\n47,1,2026-03-05", header + "\n47,1,2026-03-05,2500",
    header + '\n47,1,2026-03-05,"1400',
  ]) assert.throws(() => parse(invalid));
});

test("invalid observations are skipped without shifting valid dates or coordinates", () => {
  const rows = [
    header,
    "47,,2026-03-05,0000",
    ",1,2026-03-05,0000",
    "47,0x1,2026-03-05,0000",
    "47,10,2026-03-05,0000",
    "91,1,2026-03-05,0000",
    "47,1,2025-02-29,1200",
    "47,1,2026-03-05,2400",
    "47,1,2026-03-05,1290",
    "47,1,2026-03-05,",
    "47,1,2026-03-05,12345",
    ' "47",0,2024-02-29,0',
  ];
  const alerts = parse(rows.join("\r\n"));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].acquiredAt, "2024-02-29T00:00:00.000Z");
  assert.equal(alerts[0].longitude, 0);
});

test("optional blank measurements stay unknown and timestamps have stable IDs", () => {
  const [first, repeated] = parse([
    header + ",frp,bright_ti4,brightness,daynight,confidence,comment",
    '47,1,2026-03-05,930, ,,,,,"two, fields"',
    '47,1,2026-03-05,0930,0,,320.5,D,H,"escaped ""quote"""',
  ].join("\n"));
  assert.equal(first.id, repeated.id);
  assert.equal(first.acquiredAt, "2026-03-05T09:30:00.000Z");
  assert.equal(first.fireRadiativePower, null);
  assert.equal(first.brightness, null);
  assert.equal(first.dayNight, null);
  assert.equal(repeated.fireRadiativePower, 0);
  assert.equal(repeated.brightness, 320.5);
  assert.equal(repeated.confidence, "élevée");
  assert.equal(repeated.dayNight, "jour");
});
