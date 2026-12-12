import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { getCountry } from "../lib/countries.ts";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "server-only" || name === "next/server") {
      const stub = name === "next/server"
        ? "export const NextResponse=Response,NextRequest=Request;"
        : "export {};";
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stub) };
    }
    if (name.startsWith("@/lib/")) {
      return next(new URL(".." + name.slice(1) + ".ts", import.meta.url).href, context);
    }
    return next(name, context);
  },
});
const { getWindField } = await import("../lib/server/wind.ts");
const { GET: wind } = await import("../app/api/wind/route.ts");
const { GET: effis } = await import("../app/api/effis/route.ts");
hooks.deregister();

const country = getCountry("DE");
function weather(t, result) {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.startsWith("https://www.geoboundaries.org/")) {
      return Response.json({ simplifiedGeometryGeoJSON: "https://fixtures.invalid/boundary" });
    }
    if (url === "https://fixtures.invalid/boundary") {
      const ring = [[7, 48], [13, 48], [13, 54], [7, 54], [7, 48]];
      return Response.json({ features: [{ geometry: { type: "Polygon", coordinates: [ring] } }] });
    }
    assert.equal(new URL(url).hostname, "api.open-meteo.com");
    calls++;
    return Response.json(result(calls));
  });
  return () => calls;
}

function observation(time, speed = 5, direction = 180, gust = 12) {
  return { current: {
    time, wind_speed_10m: speed, wind_direction_10m: direction, wind_gusts_10m: gust,
  } };
}

test("invalid weather records do not discard valid adjacent grid points", async (t) => {
  weather(t, () => [
    observation("2026-03-01T22:15", 0, 360, -1),
    observation("invalid"),
    observation("2026-03-01T22:30Z", 5, 0),
    observation("2026-03-01T22:30", -1),
    observation("2026-03-01T22:30", 5, 361),
    observation(null),
    observation("2026-02-29T22:30"),
  ]);
  const data = await getWindField(country, [8, 50, 9, 51]);
  assert.equal(data.state, "ready");
  assert.deepEqual(data.points.map((p) => p.longitude), [8, 8.25]);
  assert.equal(data.points[0].speedKmh, 0);
  assert.equal(data.points[0].gustKmh, null);
  assert.equal(data.source.lastAcquisition, "2026-03-01T22:30:00.000Z");
});

test("empty or undated model results are unavailable and recover on the same viewport", async (t) => {
  const calls = weather(t, (n) => n === 1 ? [] : n === 2 ? observation(null) : observation("2026-01-03T08:30"));
  const request = () => getWindField(country, [10, 52, 11, 53]);
  for (const result of [await request(), await request()]) {
    assert.equal(result.state, "error");
    assert.equal(result.source.lastAcquisition, null);
  }
  const [a, b] = await Promise.all([request(), request()]);
  assert.equal(a.points[0].speedKmh, 5);
  assert.deepEqual(a, b);
  assert.deepEqual(await request(), a);
  assert.equal(calls(), 3);
});

test("two zoomed viewports cannot reuse a wind grid outside the displayed bounds", async (t) => {
  const calls = weather(t, () => observation("2026-03-01T22:15"));
  const a = await getWindField(country, [9.001, 50, 9.002, 51]);
  const b = await getWindField(country, [9.003, 50, 9.004, 51]);
  assert.equal(a.points[0].longitude, 9.001);
  assert.equal(b.points[0].longitude, 9.003);
  assert.equal(calls(), 2);
});

test("invalid country codes and missing coordinates stop both layer routes before any fetch", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.error());
  for (const route of [wind, effis]) {
    for (const query of ["country=ZZ&bbox=1,47,2,48", "country=FR&bbox=,47,2,48", "country=FR&bbox=1,47,0x2,48"]) {
      const result = await route({ nextUrl: new URL("https://fixtures.invalid/?" + query) });
      assert.equal(result.status, 400, query);
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
});

function effisUrl() {
  return { nextUrl: new URL("https://fixtures.invalid/?country=FR&bbox=1,47,2,48&since=2026-03-01&until=2026-03-03") };
}

test("EFFIS outages do not look like a validated empty perimeter collection", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("<html>Unavailable</html>"));
  assert.equal((await effis(effisUrl())).status, 502);
  mock.mock.mockImplementation(async () => new Response("<wfs:FeatureCollection/>"));
  const valid = await effis(effisUrl());
  assert.equal(valid.status, 200);
  assert.deepEqual((await valid.json()).areas, []);
});

test("EFFIS preserves unknown areas and discards duplicates, damaged contours and out-of-period records", async (t) => {
  const ring = "1,47 2,47 2,48 1,47";
  function feature(id, coordinates = ring, date = "2026-03-02 01:00:00") {
    return [
      "<gml:featureMember><ms:modis.ba.poly>",
      "<ms:id>" + id + "</ms:id><ms:COUNTRY>FR</ms:COUNTRY>",
      "<ms:FIREDATE>" + date + "</ms:FIREDATE>",
      "<ms:msGeometry><gml:Polygon><gml:outerBoundaryIs><gml:LinearRing>",
      "<gml:coordinates>" + coordinates + "</gml:coordinates>",
      "</gml:LinearRing></gml:outerBoundaryIs></gml:Polygon></ms:msGeometry>",
      "</ms:modis.ba.poly></gml:featureMember>",
    ].join("");
  }
  const xml = [
    "<wfs:FeatureCollection>", feature(1), feature(1),
    feature(2, "1,47 2,47 2,48 1,999 1,47"),
    feature(3, ring, "2026-02-29 01:00:00"),
    feature(4, ring, "2026-02-20 01:00:00"),
    feature(5, "1,47 ,47 2,48 1,47"),
    feature(6, "1,47 1,47 2,48 1,48"),
    "</wfs:FeatureCollection>",
  ].join("");
  t.mock.method(globalThis, "fetch", async () => new Response(xml));
  const result = await effis(effisUrl());
  assert.equal(result.status, 200);
  const { areas } = await result.json();
  assert.deepEqual(areas.map((a) => a.id), ["effis-1"]);
  assert.equal(areas[0].areaHectares, null);
  assert.equal(areas[0].firedAt, "2026-03-02T01:00:00.000Z");
  assert.deepEqual(areas[0].polygons[0][0], [47, 1]);
});
