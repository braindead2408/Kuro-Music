import { LiveDashboard } from "@/components/LiveDashboard";
import { isDashboardAuthenticated } from "@/lib/auth";
import { buildEdgeAnalyticsReport, getPublicEdgeStatus } from "@/lib/kv-analytics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [authed, edgeStatus] = await Promise.all([
    isDashboardAuthenticated(),
    getPublicEdgeStatus(),
  ]);

  const initialReport = authed ? await buildEdgeAnalyticsReport("7d", true) : null;

  return (
    <LiveDashboard
      initialAuthenticated={authed}
      initialReport={initialReport}
      edgeStatus={edgeStatus}
    />
  );
}
