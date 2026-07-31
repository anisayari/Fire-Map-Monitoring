import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
} from "@/lib/countries";
import { getLiveAircraft } from "@/lib/server/aircraft";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const requestedCountry = request.nextUrl.searchParams.get("country");
  const country = getCountry(
    isCountryCode(requestedCountry)
      ? requestedCountry
      : DEFAULT_COUNTRY_CODE,
  );
  const payload = await getLiveAircraft(country);

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
