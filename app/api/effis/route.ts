import { NextRequest, NextResponse } from "next/server";
import { readBounds, readUtcTime, type Bbox } from "@/lib/map-layers";
import type { BurnedArea } from "@/lib/types";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
  type MonitoredCountry,
} from "@/lib/countries";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EFFIS_WFS_URL =
  "https://maps.effis.emergency.copernicus.eu/effis";
const MAX_FEATURES = 250;

function parseBbox(
  value: string | null,
  country: MonitoredCountry,
): Bbox | null {
  const values = readBounds(value);
  if (!values) return null;
  const [west, south, east, north] = values;
  const [countryWest, countrySouth, countryEast, countryNorth] = country.bbox;
  if (
    west < countryWest - 1 ||
    east > countryEast + 1 ||
    south < countrySouth - 1 ||
    north > countryNorth + 1 ||
    east - west > 8.5 ||
    north - south > 8.5
  ) {
    return null;
  }

  return [west, south, east, north];
}

function xmlText(block: string, field: string): string | null {
  const match = block.match(
    new RegExp(`<ms:${field}>([\\s\\S]*?)<\\/ms:${field}>`),
  );
  return match?.[1]?.trim() || null;
}

function decodeXml(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
}

function toIsoDate(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.replace(" ", "T");
  return readUtcTime(normalized.length === 10 ? normalized + "T00:00" : normalized);
}

function parseRing(value: string): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  for (const pair of value.trim().split(/\s+/)) {
    const [lon, lat] = pair.split(",");
    const longitude = Number(lon);
    const latitude = Number(lat);
    // Joining the vertices on either side of a bad point invents a boundary.
    if (!lon || !lat || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
        !Number.isFinite(latitude) || Math.abs(latitude) > 90) return [];
    ring.push([latitude, longitude]);
  }
  const last = ring.at(-1);
  if (!last || ring[0][0] !== last[0] || ring[0][1] !== last[1]) return [];
  return ring;
}

function parseBurnedAreas(
  xml: string,
  countryCode: string,
  since: Date,
  until: Date,
): BurnedArea[] {
  const areas: BurnedArea[] = [];
  const seen = new Set<string>();
  const members = xml.matchAll(
    /<gml:featureMember>([\s\S]*?)<\/gml:featureMember>/g,
  );

  for (const member of members) {
    const block = member[1];
    const id = xmlText(block, "id");
    const firedAt = toIsoDate(xmlText(block, "FIREDATE"));
    const country = xmlText(block, "COUNTRY");
    const geometry = block.match(
      /<ms:msGeometry>([\s\S]*?)<\/ms:msGeometry>/,
    )?.[1];
    if (!id || seen.has(id) || !firedAt || country !== countryCode || !geometry ||
        Date.parse(firedAt) < since.getTime() || Date.parse(firedAt) > until.getTime()) continue;

    const polygons = Array.from(
      geometry.matchAll(
        /<gml:outerBoundaryIs>[\s\S]*?<gml:coordinates>([\s\S]*?)<\/gml:coordinates>[\s\S]*?<\/gml:outerBoundaryIs>/g,
      ),
      (match) => parseRing(match[1]),
    ).filter((ring) => ring.length >= 4);
    if (polygons.length === 0) continue;

    seen.add(id);
    const rawArea = Number(xmlText(block, "AREA_HA") ?? NaN);
    areas.push({
      id: `effis-${id}`,
      firedAt,
      finalAt: toIsoDate(xmlText(block, "FINALDATE")),
      country,
      province: xmlText(block, "PROVINCE")
        ? decodeXml(xmlText(block, "PROVINCE") as string)
        : null,
      commune: xmlText(block, "COMMUNE")
        ? decodeXml(xmlText(block, "COMMUNE") as string)
        : null,
      areaHectares: Number.isFinite(rawArea) && rawArea >= 0 ? rawArea : null,
      boundaryPointCount: polygons.reduce(
        (total, polygon) => total + polygon.length,
        0,
      ),
      polygons,
      source: "Copernicus EFFIS",
    });
  }

  return areas;
}

function buildEffisFilter(
  bbox: Bbox,
  since: Date,
  until: Date,
  countryCode: string,
): string {
  const [west, south, east, north] = bbox;
  const sinceTimestamp = since.toISOString().slice(0, 19).replace("T", " ");
  const untilTimestamp = until.toISOString().slice(0, 19).replace("T", " ");
  return [
    '<Filter xmlns="http://www.opengis.net/ogc">',
    "<And>",
    "<BBOX>",
    "<PropertyName>msGeometry</PropertyName>",
    '<gml:Box xmlns:gml="http://www.opengis.net/gml" srsName="EPSG:4326">',
    `<gml:coordinates>${west},${south} ${east},${north}</gml:coordinates>`,
    "</gml:Box>",
    "</BBOX>",
    "<PropertyIsGreaterThanOrEqualTo>",
    "<PropertyName>FIREDATE</PropertyName>",
    `<Literal>${sinceTimestamp}</Literal>`,
    "</PropertyIsGreaterThanOrEqualTo>",
    "<PropertyIsLessThanOrEqualTo>",
    "<PropertyName>FIREDATE</PropertyName>",
    `<Literal>${untilTimestamp}</Literal>`,
    "</PropertyIsLessThanOrEqualTo>",
    "<PropertyIsEqualTo>",
    "<PropertyName>COUNTRY</PropertyName>",
    `<Literal>${countryCode}</Literal>`,
    "</PropertyIsEqualTo>",
    "</And>",
    "</Filter>",
  ].join("");
}

export async function GET(request: NextRequest) {
  const requestedCountry = request.nextUrl.searchParams.get("country") ?? DEFAULT_COUNTRY_CODE;
  if (!isCountryCode(requestedCountry)) {
    return NextResponse.json({ error: "Pays invalide." }, { status: 400 });
  }
  const country = getCountry(requestedCountry);
  if (!country.coverage.effis) {
    return NextResponse.json({
      areas: [],
      source: "Copernicus EFFIS",
      truncated: false,
      fetchedAt: new Date().toISOString(),
    });
  }
  const bbox = parseBbox(request.nextUrl.searchParams.get("bbox"), country);
  const untilValue = request.nextUrl.searchParams.get("until");
  const until = untilValue ? new Date(untilValue) : new Date();
  const sinceValue = request.nextUrl.searchParams.get("since");
  const since = sinceValue
    ? new Date(sinceValue)
    : new Date(until.getTime() - 30 * 24 * 60 * 60 * 1_000);

  if (
    !bbox ||
    Number.isNaN(since.getTime()) ||
    Number.isNaN(until.getTime()) ||
    since > until ||
    until.getTime() - since.getTime() > 31 * 24 * 60 * 60 * 1_000
  ) {
    return NextResponse.json(
      { error: "Emprise ou date invalide." },
      { status: 400 },
    );
  }

  const params = new URLSearchParams({
    SERVICE: "WFS",
    VERSION: "1.0.0",
    REQUEST: "GetFeature",
    TYPENAME: "ms:modis.ba.poly",
    SRSNAME: "EPSG:4326",
    MAXFEATURES: String(MAX_FEATURES),
    SORTBY: "FIREDATE D",
    FILTER: buildEffisFilter(bbox, since, until, country.code),
  });

  try {
    const response = await fetch(`${EFFIS_WFS_URL}?${params}`, {
      cache: "no-store",
      headers: {
        Accept: "application/xml,text/xml;q=0.9,*/*;q=0.5",
        "User-Agent": "IGNIS-fire-monitor/1.0",
      },
      signal: AbortSignal.timeout(18_000),
    });
    const xml = await response.text();
    if (!response.ok || xml.includes("<ServiceException") ||
        !/<(?:wfs:)?FeatureCollection\b/.test(xml) ||
        !/(?:<\/(?:wfs:)?FeatureCollection\s*>|<(?:wfs:)?FeatureCollection\b[^>]*\/>)/.test(xml)) {
      throw new Error(`EFFIS WFS ${response.status}`);
    }

    const areas = parseBurnedAreas(xml, country.code, since, until);
    return NextResponse.json(
      {
        areas,
        source: "Copernicus EFFIS",
        truncated: areas.length >= MAX_FEATURES,
        fetchedAt: new Date().toISOString(),
      },
      {
        headers: {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=900",
        },
      },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Le service EFFIS ne répond pas.",
      },
      { status: 502 },
    );
  }
}
