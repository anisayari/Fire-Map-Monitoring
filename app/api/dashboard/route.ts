import { NextRequest, NextResponse } from "next/server";
import { buildDashboardPayload } from "@/lib/server/dashboard";
import {
  DEFAULT_COUNTRY_CODE,
  getCountry,
  isCountryCode,
} from "@/lib/countries";
import type { DashboardRange } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_RANGES = new Set<DashboardRange>([1, 7, 14, 30]);

export async function GET(request: NextRequest) {
  const requestedRange = Number(request.nextUrl.searchParams.get("days") ?? 1);
  const days = ALLOWED_RANGES.has(requestedRange as DashboardRange)
    ? (requestedRange as DashboardRange)
    : 1;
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
