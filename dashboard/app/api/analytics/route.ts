import { NextResponse } from "next/server";
import { isDashboardAuthenticated } from "@/lib/auth";
import { type AnalyticsWindow, buildEdgeAnalyticsReport } from "@/lib/kv-analytics";

export async function GET(request: Request) {
  const authed = await isDashboardAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const rawWindow = url.searchParams.get("window");
  const window: AnalyticsWindow =
    rawWindow === "24h" || rawWindow === "30d" ? rawWindow : "7d";
  const shouldProbe = url.searchParams.get("probe") !== "0";

  const report = await buildEdgeAnalyticsReport(window, shouldProbe);
  return NextResponse.json(report, {
    headers: { "Cache-Control": "no-store" },
  });
}
