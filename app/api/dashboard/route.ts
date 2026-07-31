import { NextRequest, NextResponse } from "next/server";
import { buildDashboardPayload } from "@/lib/server/dashboard";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
} from "@/lib/countries";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const requestedRange = Number(request.nextUrl.searchParams.get("days") ?? 1);
  const days = requestedRange === 7 || requestedRange === 30 ? requestedRange : 1;
  const requestedCountry = request.nextUrl.searchParams.get("country");
  const country = getCountry(
    isCountryCode(requestedCountry)
      ? requestedCountry
      : DEFAULT_COUNTRY_CODE,
  );

  const payload = await buildDashboardPayload(days, country);

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
