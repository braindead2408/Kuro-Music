const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const KV_TUNNEL_KEY = "active_tunnel";
const HEARTBEAT_TTL_SECONDS = 240; // 4-minute sliding window for live presence
const USER_TTL_SECONDS = 45 * 86400; // 45-day rolling retention key
const EVENT_SHARD_TTL_SECONDS = 4 * 86400; // 4-day buffer before FastAPI archive
const EVENT_SHARDS = 8;
const MAX_BODY_BYTES = 65536;
const MAX_EVENTS_PER_SHARD = 80;
const MAX_TUNNEL_HISTORY = 20;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function logEvent(level, message, extra = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    message,
    ...extra,
  };
  if (level === "error") {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

async function timingSafeBearerCheck(authHeader, secret) {
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice(7);
  const enc = new TextEncoder();
  const [aBuf, bBuf] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(provided)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  const a = new Uint8Array(aBuf);
  const b = new Uint8Array(bBuf);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function readBoundedJson(request) {
  const contentLen = Number(request.headers.get("Content-Length") || "0");
  if (contentLen > MAX_BODY_BYTES) {
    throw new Error("Payload too large");
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    throw new Error("Payload too large");
  }
  return JSON.parse(raw);
}

function safeStr(val, max = 64, fallback = "") {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, max) : fallback;
}

function safeNum(val, min = 0, max = 1e9, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeBool(val) {
  return Boolean(val);
}

function hashInstallShard(installId) {
  let h = 2166136261;
  for (let i = 0; i < installId.length; i += 1) {
    h ^= installId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % EVENT_SHARDS;
}

function utcHourKey(date = new Date()) {
  return date.toISOString().slice(0, 13); // YYYY-MM-DDTHH
}

function utcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD
}

function incMap(obj, key, delta = 1) {
  if (!key) return;
  const k = String(key).slice(0, 64);
  obj[k] = (obj[k] || 0) + delta;
}

function latencyBucket(ms) {
  if (ms < 250) return "lt_250";
  if (ms < 600) return "250_600";
  if (ms < 1200) return "600_1200";
  if (ms < 2500) return "1200_2500";
  return "gte_2500";
}

function extractEdgeGeo(request) {
  const cf = request.cf || {};
  return {
    country: safeStr(cf.country, 8, "XX"),
    colo: safeStr(cf.colo, 12, "EDGE"),
    continent: safeStr(cf.continent, 8, ""),
    timezone: safeStr(cf.timezone, 48, ""),
    region: safeStr(cf.regionCode || cf.region, 32, ""),
  };
}

function offlineHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Kuro-Music · Offline</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#09090B; color:#FAFAFA; font-family:system-ui,-apple-system,sans-serif; padding:24px; }
    .card { max-width:420px; background:#131316; border:1px solid rgba(255,255,255,0.1); border-radius:16px; padding:24px; text-align:center; }
    h1 { margin:0 0 8px; font-size:20px; }
    p { margin:0; color:#A1A1AA; font-size:14px; line-height:1.5; }
    .dot { display:inline-block; width:8px; height:8px; border-radius:999px; background:#F59E0B; margin-right:8px; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>Kuro-Music Server Offline</h1>
    <p>No active Cloudflare Quick Tunnel is registered yet. Make sure the home Docker stack is running and refresh in a few seconds.</p>
  </div>
</body>
</html>`;
}

function createEmptyShard(hour, shard) {
  return {
    hour,
    shard,
    updated_at: new Date().toISOString(),
    unique_ids: [],
    counts: {
      heartbeats: 0,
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
      listening_sec: 0,
      dl_bytes: 0,
    },
    lat_buckets: { lt_250: 0, "250_600": 0, "600_1200": 0, "1200_2500": 0, gte_2500: 0 },
    lat_samples: [],
    dl_speed_samples: [],
    clients: {},
    bitrates: {},
    codecs: {},
    countries: {},
    colos: {},
    variants: {},
    platforms: {},
    themes: {},
    eq_presets: {},
    dl_engines: {},
    events: [],
  };
}

async function handleTelemetryIngest(request, env, ctx, isHeartbeatOnly) {
  let body;
  try {
    body = await readBoundedJson(request);
  } catch (err) {
    return jsonResponse({ error: err?.message || "Invalid JSON body" }, 400);
  }

  const installId = safeStr(body?.install_id, 64);
  if (!installId || installId.length < 8) {
    return jsonResponse({ error: "install_id is required" }, 400);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const today = utcDayKey(now);
  const hour = utcHourKey(now);
  const geo = extractEdgeGeo(request);

  const hb = body?.heartbeat && typeof body.heartbeat === "object"
    ? body.heartbeat
    : isHeartbeatOnly
      ? body
      : null;

  const events = Array.isArray(body?.events) ? body.events.slice(0, 30) : [];

  // Compact presence metadata (<= 900 bytes, listed in 1 KV call)
  const variant = safeStr(hb?.variant ?? body?.variant, 16, "standalone");
  const platform = safeStr(hb?.platform ?? body?.platform, 16, "android");
  const appVersion = safeStr(hb?.app_version ?? body?.app_version, 24, "1.0.0");
  const osVersion = safeStr(hb?.os_version ?? body?.os_version, 24, "");
  const deviceModel = safeStr(hb?.device_model ?? body?.device_model, 40, "");
  const netType = safeStr(hb?.net_type ?? body?.net_type, 16, "unknown");
  const qualityPreset = safeStr(hb?.quality_preset, 16, "auto");
  const bitrateKbps = safeNum(hb?.bitrate_kbps, 0, 10000, 0);
  const codec = safeStr(hb?.codec, 20, "");
  const clientUsed = safeStr(hb?.client_used, 24, "");
  const screen = safeStr(hb?.screen, 24, "Home");
  const isPlaying = safeBool(hb?.is_playing);
  const ytmSignedIn = safeBool(hb?.ytm_signed_in);
  const ytmPremium = safeBool(hb?.ytm_premium);
  const eqEnabled = safeBool(hb?.eq_enabled);
  const eqPreset = safeStr(hb?.eq_preset, 20, "flat");
  const crossfadeEnabled = safeBool(hb?.crossfade_enabled);
  const sponsorBlockEnabled = safeBool(hb?.sponsorblock_enabled);
  const autoRadioEnabled = safeBool(hb?.auto_radio_enabled);
  const themeId = safeStr(hb?.theme_id, 20, "obsidian");
  const offlineTracks = safeNum(hb?.offline_tracks_count, 0, 100000, 0);
  const offlineMb = safeNum(hb?.offline_mb, 0, 1000000, 0);
  const listeningDeltaSec = Math.round(safeNum(hb?.listening_sec_delta, 0, 600, 0));

  const presenceMeta = {
    id: installId,
    v: variant,
    p: platform,
    av: appVersion,
    ov: osVersion,
    dm: deviceModel,
    c: geo.country,
    co: geo.colo,
    tz: geo.timezone,
    nt: netType,
    pl: isPlaying ? 1 : 0,
    sc: screen,
    ys: ytmSignedIn ? 1 : 0,
    yp: ytmPremium ? 1 : 0,
    q: qualityPreset,
    br: bitrateKbps,
    cd: codec,
    cl: clientUsed,
    eq: eqEnabled ? 1 : 0,
    ep: eqPreset,
    cf: crossfadeEnabled ? 1 : 0,
    sb: sponsorBlockEnabled ? 1 : 0,
    ar: autoRadioEnabled ? 1 : 0,
    th: themeId,
    ot: offlineTracks,
    om: Math.round(offlineMb * 10) / 10,
    ts: nowIso,
  };

  const writes = [];
  if (hb || isHeartbeatOnly) {
    writes.push(
      env.KURO_KV.put(`hb:${installId}`, "1", {
        expirationTtl: HEARTBEAT_TTL_SECONDS,
        metadata: presenceMeta,
      })
    );
  }

  // Upsert daily cohort key at most once per UTC day per device
  const userKey = `u:${installId}`;
  const updateDailyCohort = async () => {
    const existingUser = await env.KURO_KV.get(userKey, "json").catch(() => null);
    if (!existingUser || existingUser.last_day !== today) {
      const nextUser = {
        id: installId,
        first_seen: existingUser?.first_seen || today,
        last_day: today,
        days_count: (existingUser?.days_count || 0) + 1,
        country: geo.country,
        platform,
        variant,
        app_version: appVersion,
        ytm_signed_in: ytmSignedIn,
        ytm_premium: ytmPremium,
      };
      await env.KURO_KV.put(userKey, JSON.stringify(nextUser), {
        expirationTtl: USER_TTL_SECONDS,
        metadata: {
          fs: nextUser.first_seen,
          ld: nextUser.last_day,
          dc: nextUser.days_count,
          c: geo.country,
          p: platform,
          v: variant,
        },
      });
    }
  };
  writes.push(updateDailyCohort());

  // Aggregate events + heartbeat delta into sharded hourly KV bucket
  if (events.length > 0 || listeningDeltaSec > 0 || hb) {
    const shard = hashInstallShard(installId);
    const evKey = `ev:${hour}:${shard}`;
    const updateShard = async () => {
      const existing = await env.KURO_KV.get(evKey, "json").catch(() => null);
      const bucket = existing && typeof existing === "object"
        ? existing
        : createEmptyShard(hour, shard);
      bucket.updated_at = nowIso;

      if (!Array.isArray(bucket.unique_ids)) bucket.unique_ids = [];
      if (!bucket.unique_ids.includes(installId) && bucket.unique_ids.length < 500) {
        bucket.unique_ids.push(installId);
      }

      incMap(bucket.countries, geo.country, 1);
      incMap(bucket.colos, geo.colo, 1);
      incMap(bucket.variants, variant, 1);
      incMap(bucket.platforms, platform, 1);
      if (themeId) incMap(bucket.themes, themeId, 1);
      if (eqEnabled && eqPreset) incMap(bucket.eq_presets, eqPreset, 1);

      if (hb) {
        bucket.counts.heartbeats += 1;
      }
      if (listeningDeltaSec > 0) {
        bucket.counts.listening_sec += listeningDeltaSec;
      }

      for (const rawEv of events) {
        if (!rawEv || typeof rawEv !== "object") continue;
        const type = safeStr(rawEv.type, 40);
        if (!type) continue;

        if (type === "play_attempt") bucket.counts.plays += 1;
        else if (type === "play_start") bucket.counts.play_starts += 1;
        else if (type === "play_engaged") bucket.counts.play_engaged += 1;
        else if (type === "play_complete") bucket.counts.play_completes += 1;
        else if (type === "play_skip") bucket.counts.play_skips += 1;
        else if (type === "play_error") bucket.counts.play_errors += 1;
        else if (type === "search") bucket.counts.searches += 1;
        else if (type === "lyrics_open") bucket.counts.lyrics_opens += 1;
        else if (type === "share_card") bucket.counts.share_cards += 1;
        else if (type === "spotify_import") bucket.counts.spotify_imports += 1;
        else if (type === "auto_radio") bucket.counts.auto_radio_triggers += 1;
        else if (type === "sponsor_skip") {
          bucket.counts.sponsor_skips += 1;
          bucket.counts.sponsor_sec_saved += Math.round(safeNum(rawEv.saved_sec, 0, 600, 0));
        } else if (type === "ytm_resolve") {
          const ok = rawEv.success !== false;
          const client = safeStr(rawEv.client, 24, "UNKNOWN");
          const latMs = Math.round(safeNum(rawEv.latency_ms, 0, 60000, 0));
          const cached = safeBool(rawEv.cache_hit);
          const br = Math.round(safeNum(rawEv.bitrate_kbps, 0, 5000, 0));
          const cd = safeStr(rawEv.codec, 20);

          if (!bucket.clients[client]) {
            bucket.clients[client] = { ok: 0, fail: 0, lat_sum: 0, lat_n: 0 };
          }
          if (ok) {
            bucket.counts.resolves_ok += 1;
            bucket.clients[client].ok += 1;
          } else {
            bucket.counts.resolves_fail += 1;
            bucket.clients[client].fail += 1;
          }
          if (cached) bucket.counts.cache_hits += 1;
          if (latMs > 0) {
            bucket.clients[client].lat_sum += latMs;
            bucket.clients[client].lat_n += 1;
            incMap(bucket.lat_buckets, latencyBucket(latMs), 1);
            if (bucket.lat_samples.length < 150) {
              bucket.lat_samples.push(latMs);
            }
          }
          if (br > 0) incMap(bucket.bitrates, `${br}kbps`, 1);
          if (cd) incMap(bucket.codecs, cd.toUpperCase(), 1);
        } else if (type === "download") {
          const ok = rawEv.success !== false;
          const bytes = Math.round(safeNum(rawEv.bytes, 0, 1e9, 0));
          const mbps = safeNum(rawEv.mbps, 0, 2000, 0);
          const engine = safeStr(rawEv.engine, 24, "unknown");
          if (ok) {
            bucket.counts.downloads_ok += 1;
            bucket.counts.dl_bytes += bytes;
          } else {
            bucket.counts.downloads_fail += 1;
          }
          incMap(bucket.dl_engines, engine, 1);
          if (mbps > 0 && bucket.dl_speed_samples.length < 100) {
            bucket.dl_speed_samples.push(Math.round(mbps * 100) / 100);
          }
        }

        // Preserve granular bounded event log for FastAPI SQLite ingestion
        if (bucket.events.length >= MAX_EVENTS_PER_SHARD) {
          bucket.events.shift();
        }
        bucket.events.push({
          id: safeStr(rawEv.event_id, 40) || `${installId.slice(0, 8)}-${crypto.randomUUID().slice(0, 12)}`,
          install_id: installId,
          type,
          ts: safeStr(rawEv.ts, 32, nowIso),
          country: geo.country,
          colo: geo.colo,
          variant,
          platform,
          client: safeStr(rawEv.client, 24),
          latency_ms: rawEv.latency_ms !== undefined ? Math.round(safeNum(rawEv.latency_ms, 0, 60000, 0)) : undefined,
          bitrate_kbps: rawEv.bitrate_kbps !== undefined ? Math.round(safeNum(rawEv.bitrate_kbps, 0, 5000, 0)) : undefined,
          codec: safeStr(rawEv.codec, 20) || undefined,
          quality: safeStr(rawEv.quality, 20) || undefined,
          cache_hit: rawEv.cache_hit !== undefined ? safeBool(rawEv.cache_hit) : undefined,
          success: rawEv.success !== undefined ? safeBool(rawEv.success) : undefined,
          track_key: safeStr(rawEv.track_key, 80) || undefined,
          title: safeStr(rawEv.title, 100) || undefined,
          artist: safeStr(rawEv.artist, 80) || undefined,
          query: safeStr(rawEv.query, 80) || undefined,
          error: safeStr(rawEv.error, 160) || undefined,
          engine: safeStr(rawEv.engine, 24) || undefined,
          bytes: rawEv.bytes !== undefined ? Math.round(safeNum(rawEv.bytes, 0, 1e9, 0)) : undefined,
          mbps: rawEv.mbps !== undefined ? Math.round(safeNum(rawEv.mbps, 0, 2000, 0) * 100) / 100 : undefined,
          saved_sec: rawEv.saved_sec !== undefined ? Math.round(safeNum(rawEv.saved_sec, 0, 600, 0)) : undefined,
        });
      }

      await env.KURO_KV.put(evKey, JSON.stringify(bucket), {
        expirationTtl: EVENT_SHARD_TTL_SECONDS,
        metadata: {
          h: hour,
          s: shard,
          p: bucket.counts.plays,
          e: bucket.counts.play_errors + bucket.counts.resolves_fail,
          u: bucket.unique_ids.length,
        },
      });
    };
    writes.push(updateShard());
  }

  ctx.waitUntil(Promise.allSettled(writes));

  return jsonResponse(
    {
      ok: true,
      ts: nowIso,
      edge: { country: geo.country, colo: geo.colo },
      accepted_events: events.length,
    },
    202
  );
}

async function listAllKeys(kv, prefix, maxKeys = 2000) {
  const keys = [];
  let cursor;
  do {
    const page = await kv.list({ prefix, limit: 1000, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && keys.length < maxKeys);
  return keys;
}

async function handleTelemetrySnapshot(request, env, url) {
  const ok = await timingSafeBearerCheck(request.headers.get("Authorization") || "", env.UPDATE_SECRET || "");
  if (!ok) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const sinceHour = safeStr(url.searchParams.get("since_hour"), 20, "");
  const includeShards = url.searchParams.get("include_shards") !== "0";

  const [tunnelRaw, hbKeys, userKeys, evKeys] = await Promise.all([
    env.KURO_KV.get(KV_TUNNEL_KEY, "json").catch(() => null),
    listAllKeys(env.KURO_KV, "hb:", 1000),
    listAllKeys(env.KURO_KV, "u:", 2000),
    includeShards ? listAllKeys(env.KURO_KV, "ev:", 500) : Promise.resolve([]),
  ]);

  const activeNow = hbKeys.map((k) => k.metadata || { id: k.name.slice(3) });
  const usersMeta = userKeys.map((k) => ({ id: k.name.slice(2), ...(k.metadata || {}) }));

  const filteredEvKeys = sinceHour
    ? evKeys.filter((k) => (k.metadata?.h || k.name.slice(3, 16)) >= sinceHour)
    : evKeys;

  const shards = [];
  for (let i = 0; i < filteredEvKeys.length; i += 20) {
    const batch = filteredEvKeys.slice(i, i + 20);
    const values = await Promise.all(batch.map((k) => env.KURO_KV.get(k.name, "json").catch(() => null)));
    for (let j = 0; j < batch.length; j += 1) {
      if (values[j]) {
        shards.push({ key: batch[j].name, ...values[j] });
      }
    }
  }

  return jsonResponse({
    ok: true,
    telemetry_ready: true,
    worker_url: url.origin,
    server_ts: new Date().toISOString(),
    tunnel: tunnelRaw || null,
    active_now: activeNow,
    users_meta: usersMeta,
    shards,
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    try {
      // 1. Tunnel registration from home FastAPI server
      if (url.pathname === "/_update" && request.method === "POST") {
        const authorized = await timingSafeBearerCheck(
          request.headers.get("Authorization") || "",
          env.UPDATE_SECRET || ""
        );
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized" }, 401);
        }

        let body;
        try {
          body = await readBoundedJson(request);
        } catch {
          return jsonResponse({ error: "Invalid JSON body" }, 400);
        }

        const target = typeof body?.url === "string" ? body.url.trim().replace(/\/+$/, "") : "";
        if (!target.startsWith("https://")) {
          return jsonResponse({ error: "url must start with https://" }, 400);
        }

        const nowIso = new Date().toISOString();
        const prev = await env.KURO_KV.get(KV_TUNNEL_KEY, "json").catch(() => null);
        const prevHistory = Array.isArray(prev?.history) ? prev.history : [];
        const history =
          prev?.url === target
            ? prevHistory
            : [{ url: target, updated_at: nowIso }, ...prevHistory].slice(0, MAX_TUNNEL_HISTORY);

        const record = {
          url: target,
          worker_url: url.origin,
          server_version: safeStr(body?.server_version, 24) || prev?.server_version || "1.0.0",
          updated_at: nowIso,
          history,
        };
        await env.KURO_KV.put(KV_TUNNEL_KEY, JSON.stringify(record));
        logEvent("info", "tunnel_updated", { target, worker_url: url.origin });
        return jsonResponse({ ok: true, telemetry_ready: true, ...record }, 200);
      }

      // 2. Mobile / client telemetry ingestion & KV heartbeat
      if (
        (url.pathname === "/_telemetry/heartbeat" || url.pathname === "/_telemetry/ingest") &&
        request.method === "POST"
      ) {
        return await handleTelemetryIngest(
          request,
          env,
          ctx,
          url.pathname === "/_telemetry/heartbeat"
        );
      }

      // 3. FastAPI Admin snapshot export
      if (url.pathname === "/_telemetry/snapshot" && request.method === "GET") {
        return await handleTelemetrySnapshot(request, env, url);
      }

      // 4. Discovery endpoint
      const record = await env.KURO_KV.get(KV_TUNNEL_KEY, "json").catch(() => null);

      if (url.pathname === "/endpoint") {
        if (!record?.url) {
          return jsonResponse(
            { error: "No active tunnel registered yet", worker_url: url.origin, telemetry_ready: true },
            503
          );
        }
        return jsonResponse({ ...record, worker_url: url.origin, telemetry_ready: true }, 200);
      }

      if (!record?.url) {
        return new Response(offlineHtml(), {
          status: 503,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }

      const targetUrl = `${record.url}${url.pathname}${url.search}`;
      return new Response(null, {
        status: 302,
        headers: {
          Location: targetUrl,
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    } catch (err) {
      logEvent("error", "worker_fetch_error", {
        path: url.pathname,
        error: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse({ error: "Internal Worker error" }, 500);
    }
  },
};
