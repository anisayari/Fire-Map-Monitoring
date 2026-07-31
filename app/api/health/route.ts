import { NextResponse } from "next/server";
import { getConfigurationHealth } from "@/lib/server/dashboard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({
    api: "ok",
    generatedAt: new Date().toISOString(),
    configuration: getConfigurationHealth(),
  });
}
