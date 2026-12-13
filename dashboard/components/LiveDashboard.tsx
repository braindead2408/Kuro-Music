"use client";

import React, { useCallback, useEffect, useState } from "react";

type AnalyticsWindow = "24h" | "7d" | "30d";

export interface AnalyticsReport {
  kv_bound: boolean;
  window: AnalyticsWindow;
  generated_at: string;
  server_urls?: {
    worker_url: string | null;
    tunnel_url: string | null;
    server_version: string;
    updated_at: string | null;
    history: Array<{ url: string; updated_at: string }>;
    server_health?: {
      reachable: boolean;
      status?: string;
      version?: string;
      library_track_count?: number;
      disk_free_bytes?: number;
      disk_total_bytes?: number;
      yt_dlp_version?: string;
      ffmpeg_available?: boolean;
      error?: string;
    };
  };
  presence?: {
    online_now: number;
    playing_now: number;
    idle_now: number;
    devices: Array<{
      id: string;
      variant: string;
      platform: string;
      app_version: string;
      country: string;
      colo: string;
      net_type: string;
      is_playing: boolean;
      screen: string;
      ytm_signed_in: boolean;
      ytm_premium: boolean;
      quality: string;
      bitrate_kbps: number;
      codec: string;
      client_used: string;
      eq_enabled: boolean;
      eq_preset: string;
      theme_id: string;
      offline_tracks: number;
      offline_mb: number;
      age_sec: number;
    }>;
    countries: Array<{ key: string; count: number }>;
    colos: Array<{ key: string; count: number }>;
    networks: Array<{ key: string; count: number }>;
    screens: Array<{ key: string; count: number }>;
    variants: Array<{ key: string; count: number }>;
    platforms: Array<{ key: string; count: number }>;
  };
  growth?: {
    dau: number;
    wau: number;
    mau: number;
    stickiness_pct: number;
    total_known_devices: number;
    new_today: number;
    returning_today: number;
    ytm_signed_in_pct: number;
    ytm_premium_pct: number;
    eq_adoption_pct: number;
    geo_countries: Array<{ key: string; count: number }>;
  };
  cohorts?: Array<{ day: string; size: number; repeat_pct: number }>;
  timeseries?: Array<{
    key: string;
    label: string;
    active_devices: number;
    plays: number;
    errors: number;
    listening_min: number;
    dl_mb: number;
  }>;
  funnel?: {
    searches: number;
    play_attempts: number;
    stream_resolves: number;
    play_starts: number;
    engaged_plays: number;
    completes_or_downloads: number;
    resolve_success_pct: number;
    engagement_pct: number;
  };
  latency?: {
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    avg_ms: number;
    samples_count: number;
    buckets: Record<string, number>;
  };
  clients?: Array<{
    client: string;
    attempts: number;
    ok: number;
    fail: number;
    success_pct: number;
    cache_hits: number;
    avg_ms: number;
  }>;
  audio_quality?: {
    bitrates: Array<{ key: string; count: number }>;
    codecs: Array<{ key: string; count: number }>;
  };
  downloads?: {
    total_ok: number;
    total_fail: number;
    total_mb: number;
    avg_mbps: number;
    p95_mbps: number;
    engines: Array<{ key: string; count: number }>;
    cache_hits: number;
    cache_hit_pct: number;
  };
  features?: {
    total_listening_hours: number;
    sponsor_skips: number;
    sponsor_min_saved: number;
    auto_radio_triggers: number;
    lyrics_opens: number;
    share_cards: number;
    spotify_imports: number;
    play_skips: number;
    themes: Array<{ key: string; count: number }>;
  };
  top_content?: {
    top_tracks: Array<{ title: string; artist: string; plays: number }>;
    top_artists: Array<{ key: string; count: number }>;
    top_queries: Array<{ key: string; count: number }>;
  };
  diagnostics?: {
    recent_errors: Array<{
      ts: string;
      type: string;
      client?: string;
      platform?: string;
      country?: string;
      error: string;
    }>;
    play_errors: number;
    resolves_fail: number;
  };
}

interface LiveDashboardProps {
  initialAuthenticated: boolean;
  initialReport: AnalyticsReport | null;
  edgeStatus: {
    kv_bound: boolean;
    tunnel_registered: boolean;
    updated_at: string | null;
  };
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatIso(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function BarList({
  items,
  maxHint,
  accent = "from-violet-500 to-sky-400",
}: {
  items: Array<{ label: string; count: number }>;
  maxHint?: number;
  accent?: string;
}) {
  if (items.length === 0) {
    return <p className="text-xs text-zinc-500">No telemetry recorded in this window yet.</p>;
  }
  const maxVal = maxHint || Math.max(1, ...items.map((i) => i.count));
  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.max(3, Math.min(100, Math.round((item.count / maxVal) * 100)));
        return (
          <div key={item.label} className="grid grid-cols-[minmax(110px,140px)_1fr_auto] items-center gap-3 text-xs">
            <span className="truncate text-zinc-400" title={item.label}>
              {item.label}
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-white/5">
              <div className={`h-full rounded-full bg-gradient-to-r ${accent}`} style={{ width: `${pct}%` }} />
            </div>
            <span className="font-mono text-[11px] text-zinc-200">{item.count}</span>
          </div>
        );
      })}
    </div>
  );
}

function ChipGroup({ title, items }: { title: string; items: Array<{ key: string; count: number }> }) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-zinc-500">None active</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <span
              key={item.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300"
            >
              <span>{item.key}</span>
              <strong className="font-mono text-zinc-50">{item.count}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export const LiveDashboard: React.FC<LiveDashboardProps> = ({
  initialAuthenticated,
  initialReport,
  edgeStatus,
}) => {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [tokenInput, setTokenInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [windowRange, setWindowRange] = useState<AnalyticsWindow>(initialReport?.window ?? "7d");
  const [report, setReport] = useState<AnalyticsReport | null>(initialReport);
  const [loading, setLoading] = useState(false);
  const [liveRefresh, setLiveRefresh] = useState(true);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  const fetchReport = useCallback(async (win: AnalyticsWindow) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/analytics?window=${win}&probe=1`, { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as AnalyticsReport;
      setReport(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authenticated || !liveRefresh) return;
    const id = setInterval(() => {
      fetchReport(windowRange).catch(() => {});
    }, 15000);
    return () => clearInterval(id);
  }, [authenticated, liveRefresh, windowRange, fetchReport]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenInput }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAuthError(body.error || "Authentication failed");
        return;
      }
      setAuthenticated(true);
      setTokenInput("");
      await fetchReport(windowRange);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setReport(null);
  };

  const handleCopy = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(null), 2200);
    } catch {
      // Clipboard blocked
    }
  };

  if (!authenticated) {
    return (
      <main className="flex min-h-screen items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 via-violet-600 to-sky-500 text-xl font-bold text-white shadow-lg shadow-violet-500/25">
              K
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">Kuro-Music Edge Console</h1>
              <p className="text-xs text-zinc-400">Live Cloudflare Workers + KV Heartbeat Dashboard</p>
            </div>
          </div>

          <div className="glass-card flex items-center justify-between rounded-xl px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-medium text-zinc-200">
              <span
                className={`h-2 w-2 rounded-full ${
                  edgeStatus.tunnel_registered ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {edgeStatus.kv_bound ? "Cloudflare KV Bound" : "KV Missing"}
            </span>
            <span className="font-mono text-[11px] text-zinc-400">
              {edgeStatus.tunnel_registered ? "Tunnel Active" : "Waiting for Tunnel"}
            </span>
          </div>

          <form onSubmit={handleLogin} className="glass-card space-y-4 rounded-2xl p-6">
            <div>
              <h2 className="text-sm font-semibold text-white">Admin Access Required</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Enter your <code className="text-violet-300">CF_DISCOVERY_SECRET</code> /{" "}
                <code className="text-violet-300">UPDATE_SECRET</code> to unlock live device telemetry and tunnel URLs.
              </p>
            </div>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste Worker secret token..."
              required
              className="w-full rounded-xl border border-white/10 bg-zinc-900/90 px-3.5 py-2.5 font-mono text-xs text-white outline-none focus:border-violet-500"
            />
            {authError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {authError}
              </div>
            )}
            <button
              type="submit"
              disabled={authLoading}
              className="w-full cursor-pointer rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              {authLoading ? "Verifying at Edge..." : "Unlock Live Dashboard"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const urls = report?.server_urls;
  const p = report?.presence;
  const g = report?.growth;
  const f = report?.features;
  const lat = report?.latency;
  const fun = report?.funnel;
  const dl = report?.downloads;
  const series = report?.timeseries ?? [];
  const maxPlays = Math.max(1, ...series.map((s) => s.plays));
  const maxUsers = Math.max(1, ...series.map((s) => s.active_devices));

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 via-violet-600 to-sky-500 text-lg font-bold text-white shadow-md shadow-violet-500/25">
            K
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white">Kuro-Music Live Cloud Dashboard</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                {p?.online_now ?? 0} online
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              vinext + Next.js on Cloudflare Workers · Updated {formatIso(report?.generated_at)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-white/10 bg-white/5 p-1">
            {(["24h", "7d", "30d"] as AnalyticsWindow[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => {
                  setWindowRange(w);
                  fetchReport(w).catch(() => {});
                }}
                className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold uppercase transition ${
                  windowRange === w
                    ? "bg-violet-600 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={liveRefresh}
              onChange={(e) => setLiveRefresh(e.target.checked)}
              className="accent-violet-500"
            />
            <span>Live 15s</span>
          </label>

          <button
            type="button"
            onClick={() => fetchReport(windowRange)}
            disabled={loading}
            className="cursor-pointer rounded-xl border border-white/10 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-50"
          >
            {loading ? "Syncing..." : "Refresh"}
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="cursor-pointer rounded-xl border border-white/10 px-3 py-1.5 text-xs text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
          >
            Lock
          </button>
        </div>
      </header>

      {copiedLabel && (
        <div className="fixed right-4 top-4 z-50 rounded-xl border border-emerald-500/40 bg-zinc-900 px-4 py-2 text-xs font-medium text-emerald-300 shadow-xl">
          Copied {copiedLabel} to clipboard
        </div>
      )}

      {/* Server URLs & Origin Tunnel Hub */}
      <section className="glass-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Live Server URLs &amp; Origin Backend</h2>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              urls?.server_health?.reachable
                ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            {urls?.server_health?.reachable
              ? `Origin Online · v${urls.server_health.version} · ${urls.server_health.library_track_count ?? 0} tracks · ${formatBytes(urls.server_health.disk_free_bytes)} free`
              : `Origin Probe: ${urls?.server_health?.error || "Offline"}`}
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-white/10 bg-black/30 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <span>Permanent Discovery Worker</span>
              <span className="text-violet-300">Primary Endpoint</span>
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-zinc-100">
              {urls?.worker_url || "Not registered"}
            </p>
            {urls?.worker_url && (
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(urls.worker_url!, "Discovery URL")}
                  className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15"
                >
                  Copy
                </button>
                <a
                  href={`${urls.worker_url}/endpoint`}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
                >
                  /endpoint JSON
                </a>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-white/10 bg-black/30 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <span>Active Quick Tunnel Server URL</span>
              <span className="text-sky-300">Updated {formatIso(urls?.updated_at)}</span>
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-zinc-100">
              {urls?.tunnel_url || "No active tunnel registered"}
            </p>
            {urls?.tunnel_url && (
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(urls.tunnel_url!, "Quick Tunnel URL")}
                  className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/15"
                >
                  Copy
                </button>
                <a
                  href={urls.tunnel_url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
                >
                  Open FastAPI GUI
                </a>
              </div>
            )}
          </div>
        </div>

        {(urls?.history?.length ?? 0) > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {urls!.history.slice(0, 5).map((h) => (
              <span
                key={`${h.url}-${h.updated_at}`}
                className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-[10px] text-zinc-400"
              >
                {h.url.replace("https://", "")} · {formatIso(h.updated_at)}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Hero KPI Bento */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {[
          {
            label: "Live Online Now",
            value: String(p?.online_now ?? 0),
            sub: `${p?.playing_now ?? 0} playing · ${p?.idle_now ?? 0} idle`,
          },
          {
            label: "DAU / WAU / MAU",
            value: `${g?.dau ?? 0} / ${g?.wau ?? 0} / ${g?.mau ?? 0}`,
            sub: `${g?.stickiness_pct ?? 0}% stickiness · ${g?.new_today ?? 0} new`,
          },
          {
            label: "Listening Hours",
            value: `${f?.total_listening_hours ?? 0}h`,
            sub: `${fun?.play_starts ?? 0} starts · ${fun?.engagement_pct ?? 0}% >=30s`,
          },
          {
            label: "Resolve Latency",
            value: `${lat?.p50_ms ?? 0} ms`,
            sub: `p95 ${lat?.p95_ms ?? 0}ms · p99 ${lat?.p99_ms ?? 0}ms`,
          },
          {
            label: "YTM Auth & 256k",
            value: `${g?.ytm_signed_in_pct ?? 0}%`,
            sub: `${g?.ytm_premium_pct ?? 0}% Premium · ${g?.total_known_devices ?? 0} total`,
          },
          {
            label: "Downloads & Cache",
            value: `${dl?.total_mb ?? 0} MB`,
            sub: `${dl?.avg_mbps ?? 0} MB/s avg · ${dl?.cache_hit_pct ?? 0}% cache hit`,
          },
        ].map((kpi) => (
          <div key={kpi.label} className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{kpi.label}</p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-white">{kpi.value}</p>
            <p className="mt-1 text-[11px] text-zinc-400">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Activity Chart + Live KV Heartbeat Radar */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Activity &amp; Listening Volume</h2>
            <span className="text-[11px] text-zinc-400">Bars: Plays · Line: Active Devices</span>
          </div>
          <svg viewBox="0 0 600 190" className="h-48 w-full">
            <defs>
              <linearGradient id="dashBarGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.2" />
              </linearGradient>
            </defs>
            <line x1="20" y1="160" x2="585" y2="160" stroke="rgba(255,255,255,0.08)" />
            {series.map((pt, idx) => {
              const slot = 560 / Math.max(1, series.length);
              const bw = Math.max(4, Math.min(24, slot * 0.56));
              const bh = Math.max(3, (pt.plays / maxPlays) * 135);
              const x = 22 + idx * slot + (slot - bw) / 2;
              const y = 160 - bh;
              const showLabel =
                series.length <= 10 || idx % Math.ceil(series.length / 7) === 0 || idx === series.length - 1;
              return (
                <g key={pt.key}>
                  <rect x={x} y={y} width={bw} height={bh} rx="3" fill="url(#dashBarGrad)">
                    <title>{`${pt.label}: ${pt.plays} plays · ${pt.active_devices} users · ${pt.listening_min}m`}</title>
                  </rect>
                  {showLabel && (
                    <text x={x + bw / 2} y="178" textAnchor="middle" fill="#71717a" fontSize="10">
                      {pt.label}
                    </text>
                  )}
                </g>
              );
            })}
            {series.length > 1 && (
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2"
                points={series
                  .map((pt, idx) => {
                    const slot = 560 / series.length;
                    const cx = 22 + idx * slot + slot / 2;
                    const cy = 160 - (pt.active_devices / maxUsers) * 125;
                    return `${cx.toFixed(1)},${cy.toFixed(1)}`;
                  })
                  .join(" ")}
              />
            )}
          </svg>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Live KV Heartbeat Radar</h2>
            <span className="text-[11px] text-zinc-400">4m sliding KV TTL</span>
          </div>
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {(p?.devices?.length ?? 0) === 0 ? (
              <p className="text-xs text-zinc-500">No active devices in the last 4 minutes.</p>
            ) : (
              p!.devices.map((d) => (
                <div
                  key={`${d.id}-${d.age_sec}`}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          d.is_playing
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-white/10 text-zinc-400"
                        }`}
                      >
                        {d.is_playing ? "PLAYING" : "IDLE"}
                      </span>
                      <code className="text-zinc-200">#{d.id}</code>
                      <span className="text-zinc-400">
                        {d.country} · {d.colo}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                      {d.variant} · {d.platform} · {d.screen} · {d.net_type}
                      {d.bitrate_kbps ? ` · ${d.bitrate_kbps}k ${d.codec}` : ""}
                      {d.client_used ? ` · ${d.client_used}` : ""}
                    </p>
                  </div>
                  <span className="ml-2 shrink-0 font-mono text-[11px] text-zinc-500">{d.age_sec}s</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Edge Geo + Conversion Funnel */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card space-y-3 rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-white">Edge Geo, Cloudflare PoPs &amp; Active Context</h2>
          <ChipGroup
            title="Countries"
            items={p?.countries?.length ? p.countries : g?.geo_countries ?? []}
          />
          <ChipGroup title="Cloudflare PoP Colos" items={p?.colos ?? []} />
          <ChipGroup
            title="Screens & Networks"
            items={[...(p?.screens ?? []), ...(p?.networks ?? [])]}
          />
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Playback Conversion Funnel</h2>
            <span className="text-[11px] text-emerald-300">
              {fun?.resolve_success_pct ?? 0}% resolve · {fun?.engagement_pct ?? 0}% engage
            </span>
          </div>
          <BarList
            accent="from-emerald-400 to-sky-400"
            items={[
              { label: "Searches", count: fun?.searches ?? 0 },
              { label: "Play Attempts", count: fun?.play_attempts ?? 0 },
              { label: "Stream Resolves", count: fun?.stream_resolves ?? 0 },
              { label: "Playback Starts", count: fun?.play_starts ?? 0 },
              { label: "Engaged (>=30s)", count: fun?.engaged_plays ?? 0 },
              { label: "Completed / Saved", count: fun?.completes_or_downloads ?? 0 },
            ]}
          />
        </div>
      </section>

      {/* Latency Histogram + Client Reliability */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Stream Resolve Latency Distribution</h2>
            <span className="font-mono text-[11px] text-zinc-400">
              avg {lat?.avg_ms ?? 0}ms ({lat?.samples_count ?? 0} samples)
            </span>
          </div>
          <BarList
            items={[
              { label: "< 250ms Instant", count: lat?.buckets?.lt_250 ?? 0 },
              { label: "250 - 600ms Fast", count: lat?.buckets?.["250_600"] ?? 0 },
              { label: "600 - 1200ms Normal", count: lat?.buckets?.["600_1200"] ?? 0 },
              { label: "1.2 - 2.5s Slow", count: lat?.buckets?.["1200_2500"] ?? 0 },
              { label: ">= 2.5s Degraded", count: lat?.buckets?.gte_2500 ?? 0 },
            ]}
          />
        </div>

        <div className="glass-card rounded-2xl p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">Audio Engine &amp; InnerTube Client Matrix</h2>
          {(report?.clients?.length ?? 0) === 0 ? (
            <p className="text-xs text-zinc-500">No client resolution samples yet.</p>
          ) : (
            <div className="space-y-2">
              {report!.clients!.map((cl) => (
                <div
                  key={cl.client}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-white">{cl.client}</span>
                    <p className="text-[11px] text-zinc-400">
                      {cl.attempts} attempts · {cl.cache_hits} cache hits · avg {cl.avg_ms}ms
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      cl.success_pct >= 90
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {cl.success_pct}% OK
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Quality + Features + Content + Errors */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card space-y-4 rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-white">Audio Quality, Features &amp; Cohorts</h2>
          <BarList
            items={(report?.audio_quality?.bitrates ?? []).map((b) => ({
              label: b.key,
              count: b.count,
            }))}
          />
          <ChipGroup
            title="Codecs & Download Engines"
            items={[
              ...(report?.audio_quality?.codecs ?? []),
              ...(dl?.engines ?? []),
            ]}
          />
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300">
              SponsorBlock <strong className="text-white">{f?.sponsor_skips ?? 0} skips ({f?.sponsor_min_saved ?? 0}m)</strong>
            </span>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300">
              Auto-Radio <strong className="text-white">{f?.auto_radio_triggers ?? 0}</strong>
            </span>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300">
              Share Cards <strong className="text-white">{f?.share_cards ?? 0}</strong>
            </span>
            <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300">
              Spotify Imports <strong className="text-white">{f?.spotify_imports ?? 0}</strong>
            </span>
          </div>
          {(report?.cohorts?.length ?? 0) > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Daily Cohorts (Repeat Return Rate)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {report!.cohorts!.map((c) => (
                  <span
                    key={c.day}
                    className="rounded-lg border border-white/10 bg-violet-500/10 px-2.5 py-1 font-mono text-[11px] text-violet-200"
                  >
                    {c.day}: {c.size} users ({c.repeat_pct}% multi-day)
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="glass-card space-y-4 rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-white">Top Content &amp; Edge Diagnostics</h2>
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Top Tracks
            </p>
            {(report?.top_content?.top_tracks?.length ?? 0) === 0 ? (
              <p className="text-xs text-zinc-500">No track plays recorded yet.</p>
            ) : (
              <div className="space-y-1.5">
                {report!.top_content!.top_tracks.slice(0, 6).map((t) => (
                  <div
                    key={`${t.title}-${t.artist}`}
                    className="flex items-center justify-between text-xs text-zinc-300"
                  >
                    <span className="truncate pr-2">
                      {t.title} — <span className="text-zinc-500">{t.artist}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-zinc-400">{t.plays} plays</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <ChipGroup title="Top Search Queries" items={report?.top_content?.top_queries ?? []} />
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Recent Errors ({report?.diagnostics?.play_errors ?? 0} play · {report?.diagnostics?.resolves_fail ?? 0} resolve)
            </p>
            {(report?.diagnostics?.recent_errors?.length ?? 0) === 0 ? (
              <p className="text-xs text-emerald-400/80">Zero errors recorded in this window.</p>
            ) : (
              <div className="space-y-1.5">
                {report!.diagnostics!.recent_errors.slice(0, 5).map((err, i) => (
                  <div
                    key={`${err.ts}-${i}`}
                    className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
                  >
                    <strong>[{err.type}]</strong> {err.client || err.platform} · {err.error}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
};
