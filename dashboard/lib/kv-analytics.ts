import { env } from "cloudflare:workers";

export type AnalyticsWindow = "24h" | "7d" | "30d";

interface ActiveTunnelKV {
  url?: string;
  worker_url?: string;
  server_version?: string;
  updated_at?: string;
  history?: Array<{ url: string; updated_at: string }>;
}

interface PresenceMetaKV {
  id?: string;
  v?: string;
  p?: string;
  av?: string;
  ov?: string;
  dm?: string;
  c?: string;
  co?: string;
  tz?: string;
  nt?: string;
  pl?: number;
  sc?: string;
  ys?: number;
  yp?: number;
  q?: string;
  br?: number;
  cd?: string;
  cl?: string;
  eq?: number;
  ep?: string;
  cf?: number;
  sb?: number;
  ar?: number;
  th?: string;
  ot?: number;
  om?: number;
  ts?: string;
}

interface UserMetaKV {
  fs?: string;
  ld?: string;
  dc?: number;
  c?: string;
  p?: string;
  v?: string;
}

interface EventShardKV {
  hour?: string;
  shard?: number;
  updated_at?: string;
  unique_ids?: string[];
  counts?: Record<string, number>;
  lat_buckets?: Record<string, number>;
  lat_samples?: number[];
  dl_speed_samples?: number[];
  clients?: Record<string, { ok?: number; fail?: number; lat_sum?: number; lat_n?: number }>;
  bitrates?: Record<string, number>;
  codecs?: Record<string, number>;
  countries?: Record<string, number>;
  colos?: Record<string, number>;
  variants?: Record<string, number>;
  platforms?: Record<string, number>;
  themes?: Record<string, number>;
  eq_presets?: Record<string, number>;
  dl_engines?: Record<string, number>;
  events?: Array<{
    id?: string;
    install_id?: string;
    type?: string;
    ts?: string;
    country?: string;
    colo?: string;
    variant?: string;
    platform?: string;
    client?: string;
    latency_ms?: number;
    bitrate_kbps?: number;
    codec?: string;
    cache_hit?: boolean;
    success?: boolean;
    track_key?: string;
    title?: string;
    artist?: string;
    query?: string;
    error?: string;
    engine?: string;
    bytes?: number;
    mbps?: number;
  }>;
}

export interface ServerHealthProbe {
  reachable: boolean;
  status?: string;
  version?: string;
  library_track_count?: number;
  disk_free_bytes?: number;
  disk_total_bytes?: number;
  yt_dlp_version?: string;
  ffmpeg_available?: boolean;
  error?: string;
}

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return Math.round(sorted[0]! * 10) / 10;
  const k = (sorted.length - 1) * (pct / 100);
  const f = Math.floor(k);
  const c = Math.ceil(k);
  if (f === c) return Math.round(sorted[f]! * 10) / 10;
  const val = sorted[f]! * (c - k) + sorted[c]! * (k - f);
  return Math.round(val * 10) / 10;
}

function topEntries(map: Map<string, number>, limit = 10): Array<{ key: string; count: number }> {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ key, count }));
}

function inc(map: Map<string, number>, key: string | undefined, delta = 1) {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + delta);
}

async function listAllKv<M>(
  kv: KVNamespace,
  prefix: string,
  maxKeys = 1000
): Promise<Array<{ name: string; metadata?: M }>> {
  const keys: Array<{ name: string; metadata?: M }> = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list<M>({ prefix, limit: 1000, cursor });
    for (const k of page.keys) {
      keys.push({ name: k.name, metadata: k.metadata });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && keys.length < maxKeys);
  return keys;
}

async function probeServerHealth(tunnelUrl: string | undefined): Promise<ServerHealthProbe> {
  if (!tunnelUrl) {
    return { reachable: false, error: "No Quick Tunnel URL registered" };
  }
  try {
    const res = await fetch(`${tunnelUrl.replace(/\/+$/, "")}/api/health`, {
      headers: { "User-Agent": "Kuro-Dashboard/1.0" },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      return { reachable: false, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as Record<string, unknown>;
    return {
      reachable: true,
      status: String(data.status ?? "ok"),
      version: String(data.version ?? "1.0.0"),
      library_track_count: Number(data.library_track_count ?? 0),
      disk_free_bytes: Number(data.disk_free_bytes ?? 0),
      disk_total_bytes: Number(data.disk_total_bytes ?? 0),
      yt_dlp_version: typeof data.yt_dlp_version === "string" ? data.yt_dlp_version : undefined,
      ffmpeg_available: Boolean(data.ffmpeg_available),
    };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : "Origin unreachable",
    };
  }
}

export async function getPublicEdgeStatus() {
  const kv = (env as unknown as { KURO_KV?: KVNamespace }).KURO_KV;
  if (!kv) {
    return { kv_bound: false, tunnel_registered: false, updated_at: null };
  }
  const tunnel = await kv.get<ActiveTunnelKV>("active_tunnel", "json").catch(() => null);
  return {
    kv_bound: true,
    tunnel_registered: Boolean(tunnel?.url),
    updated_at: tunnel?.updated_at ?? null,
  };
}

export async function buildEdgeAnalyticsReport(
  window: AnalyticsWindow = "7d",
  shouldProbeServer = true
) {
  const kv = (env as unknown as { KURO_KV?: KVNamespace }).KURO_KV;
  const now = new Date();
  const nowMs = now.getTime();
  const todayStr = now.toISOString().slice(0, 10);
  const daysBack = window === "24h" ? 1 : window === "30d" ? 30 : 7;
  const sinceMs = window === "24h" ? nowMs - 24 * 3600 * 1000 : nowMs - daysBack * 86400 * 1000;
  const sinceHour = new Date(sinceMs).toISOString().slice(0, 13);
  const sinceDay = new Date(sinceMs).toISOString().slice(0, 10);
  const wauDay = new Date(nowMs - 7 * 86400 * 1000).toISOString().slice(0, 10);
  const mauDay = new Date(nowMs - 30 * 86400 * 1000).toISOString().slice(0, 10);

  if (!kv) {
    return {
      kv_bound: false,
      window,
      generated_at: now.toISOString(),
    };
  }

  const [tunnelRaw, hbKeys, userKeys, evKeys] = await Promise.all([
    kv.get<ActiveTunnelKV>("active_tunnel", "json").catch(() => null),
    listAllKv<PresenceMetaKV>(kv, "hb:", 1000),
    listAllKv<UserMetaKV>(kv, "u:", 2000),
    listAllKv<{ h?: string }>(kv, "ev:", 400),
  ]);

  const filteredEvKeys = evKeys.filter((k) => {
    const h = k.metadata?.h || k.name.slice(3, 16);
    return h >= sinceHour;
  });

  const [shards, serverHealth] = await Promise.all([
    Promise.all(
      filteredEvKeys.slice(0, 120).map((k) => kv.get<EventShardKV>(k.name, "json").catch(() => null))
    ),
    shouldProbeServer ? probeServerHealth(tunnelRaw?.url) : Promise.resolve({ reachable: false }),
  ]);

  // 1. Live KV Presence Radar
  const cutoffIso = new Date(nowMs - 5 * 60 * 1000).toISOString();
  const liveCountries = new Map<string, number>();
  const liveColos = new Map<string, number>();
  const liveNetworks = new Map<string, number>();
  const liveScreens = new Map<string, number>();
  const liveVariants = new Map<string, number>();
  const livePlatforms = new Map<string, number>();

  const liveDevices = hbKeys
    .map((k) => k.metadata || { id: k.name.slice(3) })
    .filter((d) => !d.ts || d.ts >= cutoffIso)
    .map((d) => {
      const tsMs = d.ts ? Date.parse(d.ts) : nowMs;
      const ageSec = Number.isFinite(tsMs) ? Math.max(0, Math.round((nowMs - tsMs) / 1000)) : 0;
      const country = d.c || "XX";
      const colo = d.co || "EDGE";
      const net = d.nt || "unknown";
      const screen = d.sc || "Home";
      const variant = d.v || "standalone";
      const platform = d.p || "android";

      inc(liveCountries, country);
      inc(liveColos, colo);
      inc(liveNetworks, net);
      inc(liveScreens, screen);
      inc(liveVariants, variant);
      inc(livePlatforms, platform);

      return {
        id: String(d.id || "").slice(0, 8),
        variant,
        platform,
        app_version: d.av || "1.0.0",
        country,
        colo,
        net_type: net,
        is_playing: Boolean(d.pl),
        screen,
        ytm_signed_in: Boolean(d.ys),
        ytm_premium: Boolean(d.yp),
        quality: d.q || "auto",
        bitrate_kbps: Number(d.br || 0),
        codec: d.cd || "",
        client_used: d.cl || "",
        eq_enabled: Boolean(d.eq),
        eq_preset: d.ep || "flat",
        theme_id: d.th || "obsidian",
        offline_tracks: Number(d.ot || 0),
        offline_mb: Number(d.om || 0),
        age_sec: ageSec,
      };
    })
    .sort((a, b) => Number(b.is_playing) - Number(a.is_playing) || a.age_sec - b.age_sec);

  const playingNow = liveDevices.filter((d) => d.is_playing).length;
  const activePremiumNow = liveDevices.filter((d) => d.ytm_premium).length;
  const activeSignedInNow = liveDevices.filter((d) => d.ytm_signed_in).length;
  const activeEqNow = liveDevices.filter((d) => d.eq_enabled).length;

  // 2. Growth, DAU/WAU/MAU & Cohort Retention
  const dauSet = new Set<string>();
  const wauSet = new Set<string>();
  const mauSet = new Set<string>();
  let newToday = 0;
  const cohortCounts = new Map<string, { size: number; activeDays: number }>();
  const geoCountries = new Map<string, number>();

  for (const u of userKeys) {
    const id = u.name.slice(2);
    const fs = u.metadata?.fs || todayStr;
    const ld = u.metadata?.ld || fs;
    const dc = Number(u.metadata?.dc || 1);
    inc(geoCountries, u.metadata?.c || "XX");

    if (ld === todayStr) dauSet.add(id);
    if (ld >= wauDay) wauSet.add(id);
    if (ld >= mauDay) mauSet.add(id);
    if (fs === todayStr) newToday += 1;

    if (fs >= wauDay) {
      const prev = cohortCounts.get(fs) || { size: 0, activeDays: 0 };
      prev.size += 1;
      if (dc > 1) prev.activeDays += 1;
      cohortCounts.set(fs, prev);
    }
  }

  for (const d of liveDevices) {
    if (d.id) {
      dauSet.add(d.id);
      wauSet.add(d.id);
      mauSet.add(d.id);
    }
  }

  // 3. Aggregate Shards -> Totals, Time-Series, Latency, Clients, Content, Errors
  const totals = {
    listening_sec: 0,
    dl_bytes: 0,
    plays: 0,
    play_starts: 0,
    play_engaged: 0,
    play_completes: 0,
    play_skips: 0,
    play_errors: 0,
    resolves_ok: 0,
    resolves_fail: 0,
    cache_hits: 0,
    downloads_ok: 0,
    downloads_fail: 0,
    searches: 0,
    lyrics_opens: 0,
    share_cards: 0,
    spotify_imports: 0,
    sponsor_skips: 0,
    sponsor_sec_saved: 0,
    auto_radio_triggers: 0,
  };

  const latBuckets: Record<string, number> = {
    lt_250: 0,
    "250_600": 0,
    "600_1200": 0,
    "1200_2500": 0,
    gte_2500: 0,
  };
  const latSamples: number[] = [];
  const dlSpeeds: number[] = [];
  const bitrates = new Map<string, number>();
  const codecs = new Map<string, number>();
  const themes = new Map<string, number>();
  const dlEngines = new Map<string, number>();
  const clientAgg = new Map<
    string,
    { ok: number; fail: number; latSum: number; latN: number; cacheHits: number }
  >();
  const topTracks = new Map<string, { title: string; artist: string; plays: number }>();
  const topArtists = new Map<string, number>();
  const topQueries = new Map<string, number>();
  const recentErrors: Array<{
    ts: string;
    type: string;
    client?: string;
    platform?: string;
    country?: string;
    error: string;
  }> = [];

  const bucketSeries = new Map<
    string,
    { plays: number; errors: number; listeningSec: number; dlBytes: number; users: Set<string> }
  >();

  for (const sh of shards) {
    if (!sh) continue;
    const c = sh.counts || {};
    for (const key of Object.keys(totals) as Array<keyof typeof totals>) {
      totals[key] += Number(c[key] || 0);
    }

    if (sh.lat_buckets) {
      for (const bk of Object.keys(latBuckets)) {
        latBuckets[bk]! += Number(sh.lat_buckets[bk] || 0);
      }
    }
    if (Array.isArray(sh.lat_samples)) {
      for (const ms of sh.lat_samples) {
        if (typeof ms === "number" && ms > 0) latSamples.push(ms);
      }
    }
    if (Array.isArray(sh.dl_speed_samples)) {
      for (const s of sh.dl_speed_samples) {
        if (typeof s === "number" && s > 0) dlSpeeds.push(s);
      }
    }

    for (const [k, v] of Object.entries(sh.bitrates || {})) inc(bitrates, k, Number(v));
    for (const [k, v] of Object.entries(sh.codecs || {})) inc(codecs, k, Number(v));
    for (const [k, v] of Object.entries(sh.themes || {})) inc(themes, k, Number(v));
    for (const [k, v] of Object.entries(sh.dl_engines || {})) inc(dlEngines, k, Number(v));

    for (const [cl, info] of Object.entries(sh.clients || {})) {
      const prev = clientAgg.get(cl) || { ok: 0, fail: 0, latSum: 0, latN: 0, cacheHits: 0 };
      prev.ok += Number(info.ok || 0);
      prev.fail += Number(info.fail || 0);
      prev.latSum += Number(info.lat_sum || 0);
      prev.latN += Number(info.lat_n || 0);
      clientAgg.set(cl, prev);
    }

    const hour = sh.hour || "";
    const seriesKey = window === "24h" ? hour : hour.slice(0, 10);
    if (seriesKey) {
      const cur = bucketSeries.get(seriesKey) || {
        plays: 0,
        errors: 0,
        listeningSec: 0,
        dlBytes: 0,
        users: new Set<string>(),
      };
      cur.plays += Number(c.plays || 0);
      cur.errors += Number(c.play_errors || 0) + Number(c.resolves_fail || 0);
      cur.listeningSec += Number(c.listening_sec || 0);
      cur.dlBytes += Number(c.dl_bytes || 0);
      for (const uid of sh.unique_ids || []) cur.users.add(uid);
      bucketSeries.set(seriesKey, cur);
    }

    for (const ev of sh.events || []) {
      if (ev.type === "ytm_resolve" && ev.cache_hit && ev.client) {
        const cl = clientAgg.get(ev.client);
        if (cl) cl.cacheHits += 1;
      }
      if (
        (ev.type === "play_start" || ev.type === "play_engaged" || ev.type === "play_attempt") &&
        ev.title
      ) {
        const tk = ev.track_key || ev.title;
        const prev = topTracks.get(tk) || { title: ev.title, artist: ev.artist || "Unknown", plays: 0 };
        prev.plays += 1;
        topTracks.set(tk, prev);
        if (ev.artist) inc(topArtists, ev.artist);
      }
      if (ev.type === "search" && ev.query) {
        inc(topQueries, ev.query.trim().toLowerCase());
      }
      if ((ev.type === "play_error" || ev.success === false) && (ev.error || ev.title)) {
        recentErrors.push({
          ts: ev.ts || now.toISOString(),
          type: ev.type || "error",
          client: ev.client,
          platform: ev.platform,
          country: ev.country,
          error: ev.error || ev.title || "Stream failed",
        });
      }
    }
  }

  // Build dense time-series slots
  const timeseries: Array<{
    key: string;
    label: string;
    active_devices: number;
    plays: number;
    errors: number;
    listening_min: number;
    dl_mb: number;
  }> = [];

  if (window === "24h") {
    for (let i = 23; i >= 0; i -= 1) {
      const hk = new Date(nowMs - i * 3600 * 1000).toISOString().slice(0, 13);
      const b = bucketSeries.get(hk);
      timeseries.push({
        key: hk,
        label: `${hk.slice(11, 13)}:00`,
        active_devices: b ? b.users.size : 0,
        plays: b?.plays ?? 0,
        errors: b?.errors ?? 0,
        listening_min: Math.round(((b?.listeningSec ?? 0) / 60) * 10) / 10,
        dl_mb: Math.round(((b?.dlBytes ?? 0) / (1024 * 1024)) * 10) / 10,
      });
    }
  } else {
    for (let i = daysBack - 1; i >= 0; i -= 1) {
      const dk = new Date(nowMs - i * 86400 * 1000).toISOString().slice(0, 10);
      if (dk < sinceDay) continue;
      const b = bucketSeries.get(dk);
      timeseries.push({
        key: dk,
        label: dk.slice(5),
        active_devices: b ? b.users.size : 0,
        plays: b?.plays ?? 0,
        errors: b?.errors ?? 0,
        listening_min: Math.round(((b?.listeningSec ?? 0) / 60) * 10) / 10,
        dl_mb: Math.round(((b?.dlBytes ?? 0) / (1024 * 1024)) * 10) / 10,
      });
    }
  }

  latSamples.sort((a, b) => a - b);
  dlSpeeds.sort((a, b) => a - b);

  const clientsMatrix = Array.from(clientAgg.entries())
    .map(([client, st]) => {
      const attempts = st.ok + st.fail;
      return {
        client,
        attempts,
        ok: st.ok,
        fail: st.fail,
        success_pct: attempts > 0 ? Math.round((st.ok / attempts) * 1000) / 10 : 0,
        cache_hits: st.cacheHits,
        avg_ms: st.latN > 0 ? Math.round(st.latSum / st.latN) : 0,
      };
    })
    .sort((a, b) => b.attempts - a.attempts);

  const dau = dauSet.size;
  const wau = wauSet.size;
  const mau = mauSet.size;
  const stickinessPct = mau > 0 ? Math.round((dau / mau) * 1000) / 10 : 0;

  return {
    kv_bound: true,
    window,
    generated_at: now.toISOString(),
    server_urls: {
      worker_url: tunnelRaw?.worker_url || null,
      tunnel_url: tunnelRaw?.url || null,
      server_version: tunnelRaw?.server_version || "1.0.0",
      updated_at: tunnelRaw?.updated_at || null,
      history: tunnelRaw?.history || [],
      server_health: serverHealth,
    },
    presence: {
      online_now: liveDevices.length,
      playing_now: playingNow,
      idle_now: Math.max(0, liveDevices.length - playingNow),
      devices: liveDevices.slice(0, 40),
      countries: topEntries(liveCountries, 12),
      colos: topEntries(liveColos, 12),
      networks: topEntries(liveNetworks, 6),
      screens: topEntries(liveScreens, 8),
      variants: topEntries(liveVariants, 4),
      platforms: topEntries(livePlatforms, 4),
    },
    growth: {
      dau,
      wau,
      mau,
      stickiness_pct: stickinessPct,
      total_known_devices: Math.max(userKeys.length, liveDevices.length),
      new_today: newToday,
      returning_today: Math.max(0, dau - newToday),
      ytm_signed_in_pct: liveDevices.length
        ? Math.round((activeSignedInNow / liveDevices.length) * 1000) / 10
        : 0,
      ytm_premium_pct: liveDevices.length
        ? Math.round((activePremiumNow / liveDevices.length) * 1000) / 10
        : 0,
      eq_adoption_pct: liveDevices.length
        ? Math.round((activeEqNow / liveDevices.length) * 1000) / 10
        : 0,
      geo_countries: topEntries(geoCountries, 12),
    },
    cohorts: Array.from(cohortCounts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 7)
      .map(([day, info]) => ({
        day,
        size: info.size,
        repeat_pct: info.size > 0 ? Math.round((info.activeDays / info.size) * 1000) / 10 : 0,
      })),
    timeseries,
    funnel: {
      searches: totals.searches,
      play_attempts: totals.plays,
      stream_resolves: totals.resolves_ok,
      play_starts: totals.play_starts,
      engaged_plays: totals.play_engaged,
      completes_or_downloads: totals.play_completes + totals.downloads_ok,
      resolve_success_pct:
        totals.resolves_ok + totals.resolves_fail > 0
          ? Math.round((totals.resolves_ok / (totals.resolves_ok + totals.resolves_fail)) * 1000) / 10
          : 0,
      engagement_pct:
        totals.play_starts > 0
          ? Math.round((totals.play_engaged / totals.play_starts) * 1000) / 10
          : 0,
    },
    latency: {
      p50_ms: percentile(latSamples, 50),
      p95_ms: percentile(latSamples, 95),
      p99_ms: percentile(latSamples, 99),
      avg_ms:
        latSamples.length > 0
          ? Math.round(latSamples.reduce((a, b) => a + b, 0) / latSamples.length)
          : 0,
      samples_count: latSamples.length,
      buckets: latBuckets,
    },
    clients: clientsMatrix,
    audio_quality: {
      bitrates: topEntries(bitrates, 8),
      codecs: topEntries(codecs, 8),
    },
    downloads: {
      total_ok: totals.downloads_ok,
      total_fail: totals.downloads_fail,
      total_mb: Math.round((totals.dl_bytes / (1024 * 1024)) * 10) / 10,
      avg_mbps:
        dlSpeeds.length > 0
          ? Math.round((dlSpeeds.reduce((a, b) => a + b, 0) / dlSpeeds.length) * 100) / 100
          : 0,
      p95_mbps: percentile(dlSpeeds, 95),
      engines: topEntries(dlEngines, 6),
      cache_hits: totals.cache_hits,
      cache_hit_pct:
        totals.resolves_ok + totals.cache_hits > 0
          ? Math.round((totals.cache_hits / (totals.resolves_ok + totals.cache_hits)) * 1000) / 10
          : 0,
    },
    features: {
      total_listening_hours: Math.round((totals.listening_sec / 3600) * 100) / 100,
      sponsor_skips: totals.sponsor_skips,
      sponsor_min_saved: Math.round((totals.sponsor_sec_saved / 60) * 10) / 10,
      auto_radio_triggers: totals.auto_radio_triggers,
      lyrics_opens: totals.lyrics_opens,
      share_cards: totals.share_cards,
      spotify_imports: totals.spotify_imports,
      play_skips: totals.play_skips,
      themes: topEntries(themes, 8),
    },
    top_content: {
      top_tracks: Array.from(topTracks.values())
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 10),
      top_artists: topEntries(topArtists, 8),
      top_queries: topEntries(topQueries, 10),
    },
    diagnostics: {
      recent_errors: recentErrors
        .sort((a, b) => b.ts.localeCompare(a.ts))
        .slice(0, 20),
      play_errors: totals.play_errors,
      resolves_fail: totals.resolves_fail,
    },
  };
}
