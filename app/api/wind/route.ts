import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
} from "@/lib/countries";
import { getWindField } from "@/lib/server/wind";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function parseBbox(
  value: string | null,
  countryBbox: [number, number, number, number],
): [number, number, number, number] | null {
  if (!value) return countryBbox;
  const coordinates = value.split(",").map(Number);
  if (
    coordinates.length !== 4 ||
    coordinates.some((coordinate) => !Number.isFinite(coordinate))
  ) {
    return null;
  }
  const [west, south, east, north] = coordinates;
  const [countryWest, countrySouth, countryEast, countryNorth] = countryBbox;
  const clipped: [number, number, number, number] = [
    Math.max(west, countryWest),
    Math.max(south, countrySouth),
    Math.min(east, countryEast),
    Math.min(north, countryNorth),
  ];
  return clipped[0] < clipped[2] && clipped[1] < clipped[3] ? clipped : null;
}

export async function GET(request: NextRequest) {
  const requestedCountry = request.nextUrl.searchParams.get("country");
  const country = getCountry(
    isCountryCode(requestedCountry)
      ? requestedCountry
      : DEFAULT_COUNTRY_CODE,
  );
  const bbox = parseBbox(
    request.nextUrl.searchParams.get("bbox"),
    country.bbox,
  );
  if (!bbox) {
    return NextResponse.json(
      { error: "Emprise météo invalide." },
      { status: 400 },
    );
  }

  const payload = await getWindField(country, bbox);
  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
