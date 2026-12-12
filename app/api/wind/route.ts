import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
} from "@/lib/countries";
import { clipBounds, readBounds } from "@/lib/map-layers";
import { getWindField } from "@/lib/server/wind";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const requestedCountry = request.nextUrl.searchParams.get("country") ?? DEFAULT_COUNTRY_CODE;
  if (!isCountryCode(requestedCountry)) {
    return NextResponse.json({ error: "Pays invalide." }, { status: 400 });
  }
  const country = getCountry(requestedCountry);
  const raw = request.nextUrl.searchParams.get("bbox");
  const bounds = raw === null ? country.bbox : readBounds(raw);
  const bbox = bounds && clipBounds(bounds, country.bbox);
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
