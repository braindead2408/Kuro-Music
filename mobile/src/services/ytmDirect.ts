import axios from "axios";
import { Platform } from "react-native";
import { upgradeHdCoverUrl } from "../api/client";
import { telemetry } from "./telemetry";
import type { YTMAudioQuality } from "../store/useAppStore";
import type {
  YTMAuthStatusDTO,
  YTMHomeHubDTO,
  YTMHomeShelfDTO,
  YTMLibraryDTO,
  YTMPlaylistDetailDTO,
  YTMPlaylistSummaryDTO,
  YTMTrackDTO,
} from "../types/music";

const YTM_ORIGIN = "https://music.youtube.com";
const YT_WWW_ORIGIN = "https://www.youtube.com";
const DEFAULT_WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const VISIONOS_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IOS_PRODUCER_UA =
  "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const ANDROID_VR_UA =
  "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";

export interface YTMDirectSession {
  cookies: string;
  userAgent?: string;
  authUser: string;
  accountLabel: string;
  updatedAt: string;
}

export interface ResolvedYtmAudioStream {
  url: string;
  headers: Record<string, string>;
  mimeType: string;
  qualityLabel: string;
  contentLength?: number;
  loudnessDb?: number;
  durationSeconds?: number;
  expiresAt: number;
  clientUsed?: string;
  bitrateKbps?: number;
  codec?: string;
  isPremium?: boolean;
}

interface CachedStreamEntry extends ResolvedYtmAudioStream {
  videoId: string;
}

const streamCache = new Map<string, CachedStreamEntry>();
let cachedVisitorData: string | null = null;

// ---------------------------------------------------------------------------
// Region / Locale Detection
// ---------------------------------------------------------------------------
const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Asia/Mumbai": "IN",
  "Europe/London": "GB",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU",
  "Australia/Perth": "AU",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Montreal": "CA",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL",
  "America/Sao_Paulo": "BR",
  "America/Mexico_City": "MX",
  "Asia/Singapore": "SG",
  "Asia/Dubai": "AE",
  "Asia/Manila": "PH",
  "Asia/Jakarta": "ID",
  "Asia/Bangkok": "TH",
  "Asia/Karachi": "PK",
  "Asia/Dhaka": "BD",
};

export function detectUserRegion(): { hl: string; gl: string } {
  let hl = "en";
  let localeRegion: string | null = null;
  let tzRegion: string | null = null;

  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    if (resolved.locale) {
      const parts = resolved.locale.split(/[-_]/);
      if (parts[0] && /^[a-z]{2}$/i.test(parts[0])) {
        hl = parts[0].toLowerCase();
      }
      for (let i = 1; i < parts.length; i++) {
        const seg = parts[i];
        if (seg && /^[A-Z]{2}$/.test(seg)) {
          localeRegion = seg;
          break;
        }
      }
    }
    if (resolved.timeZone && TIMEZONE_TO_COUNTRY[resolved.timeZone]) {
      tzRegion = TIMEZONE_TO_COUNTRY[resolved.timeZone] ?? null;
    }
  } catch {
    // Fallback below
  }

  // Prefer explicit non-US locale region; otherwise prefer timezone country (handles en-US Android defaults in India/EU/etc.)
  const gl =
    localeRegion && localeRegion !== "US"
      ? localeRegion
      : tzRegion ?? localeRegion ?? "US";

  return { hl, gl };
}

// ---------------------------------------------------------------------------
// Pure TypeScript SHA-1 (used for YouTube SAPISIDHASH Authorization header)
// ---------------------------------------------------------------------------
function sha1Hex(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(++i);
      const cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) {
    bytes.push(0);
  }
  const high = Math.floor(bitLen / 0x100000000);
  const low = bitLen >>> 0;
  bytes.push(
    (high >>> 24) & 0xff,
    (high >>> 16) & 0xff,
    (high >>> 8) & 0xff,
    high & 0xff,
    (low >>> 24) & 0xff,
    (low >>> 16) & 0xff,
    (low >>> 8) & 0xff,
    low & 0xff
  );

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Int32Array(80);
  const rol = (n: number, c: number) => ((n << c) | (n >>> (32 - c))) >>> 0;

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const b0 = bytes[offset + i * 4] ?? 0;
      const b1 = bytes[offset + i * 4 + 1] ?? 0;
      const b2 = bytes[offset + i * 4 + 2] ?? 0;
      const b3 = bytes[offset + i * 4 + 3] ?? 0;
      w[i] = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3;
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rol((w[i - 3] ?? 0) ^ (w[i - 8] ?? 0) ^ (w[i - 14] ?? 0) ^ (w[i - 16] ?? 0), 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rol(a, 5) + f + e + k + (w[i] ?? 0)) >>> 0;
      e = d;
      d = c;
      c = rol(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, "0")).join("");
}

function parseCookieMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const chunk = part.trim();
    const eq = chunk.indexOf("=");
    if (eq <= 0) continue;
    const key = chunk.slice(0, eq).trim();
    const val = chunk.slice(eq + 1).trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return out;
}

function buildSapisidAuthorization(sapisid: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const digest = sha1Hex(`${ts} ${sapisid} ${YTM_ORIGIN}`);
  return `SAPISIDHASH ${ts}_${digest}`;
}

function buildWebRemixHeaders(session?: YTMDirectSession | null): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": session?.userAgent?.trim() || DEFAULT_WEB_UA,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Content-Type": "application/json",
    Origin: YTM_ORIGIN,
    "X-Origin": YTM_ORIGIN,
    Referer: `${YTM_ORIGIN}/`,
  };

  if (session?.cookies) {
    const map = parseCookieMap(session.cookies);
    const sapisid =
      map["__Secure-3PAPISID"] || map["SAPISID"] || map["__Secure-1PAPISID"];
    if (sapisid) {
      let cookieStr = session.cookies;
      if (!map["__Secure-3PAPISID"]) {
        cookieStr = `${cookieStr}; __Secure-3PAPISID=${sapisid}`;
      }
      headers.Cookie = cookieStr;
      headers.Authorization = buildSapisidAuthorization(sapisid);
      headers["X-Goog-AuthUser"] = session.authUser || "0";
    }
  }

  return headers;
}

function webRemixContext() {
  const { hl, gl } = detectUserRegion();
  return {
    client: {
      clientName: "WEB_REMIX",
      clientVersion: "1.20250101.01.00",
      hl,
      gl,
    },
  };
}

async function postWebRemix(
  path: string,
  body: Record<string, unknown>,
  session?: YTMDirectSession | null
): Promise<Record<string, unknown>> {
  const res = await axios.post<Record<string, unknown>>(
    `${YTM_ORIGIN}${path}?prettyPrint=false`,
    {
      context: webRemixContext(),
      ...body,
    },
    {
      headers: buildWebRemixHeaders(session),
      timeout: 15000,
    }
  );
  return res.data;
}

async function getVisitorData(): Promise<string | null> {
  if (cachedVisitorData) return cachedVisitorData;
  const { hl, gl } = detectUserRegion();
  try {
    const res = await axios.post<JsonObj>(
      `${YT_WWW_ORIGIN}/youtubei/v1/visitor_id?prettyPrint=false`,
      {
        context: {
          client: {
            clientName: "VISIONOS",
            clientVersion: "1.02",
            hl,
            gl,
          },
        },
      },
      {
        headers: {
          "User-Agent": VISIONOS_UA,
          "Content-Type": "application/json",
        },
        timeout: 8000,
      }
    );
    const vd = asObj(res.data.responseContext)?.visitorData;
    if (typeof vd === "string" && vd) {
      cachedVisitorData = vd;
      return vd;
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

// ---------------------------------------------------------------------------
// JSON Parsing Helpers for YouTube Music InnerTube Responses
// ---------------------------------------------------------------------------
type JsonObj = Record<string, unknown>;

function asObj(val: unknown): JsonObj | null {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as JsonObj) : null;
}

function asArr(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function walkCollect(root: unknown, key: string, limit = 120): JsonObj[] {
  const out: JsonObj[] = [];
  const visit = (node: unknown) => {
    if (out.length >= limit || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
        if (out.length >= limit) break;
      }
      return;
    }
    const obj = node as JsonObj;
    if (key in obj) {
      const target = asObj(obj[key]);
      if (target) out.push(target);
      if (out.length >= limit) return;
    }
    for (const v of Object.values(obj)) {
      visit(v);
      if (out.length >= limit) break;
    }
  };
  visit(root);
  return out;
}

function runsToText(node: unknown): string {
  const obj = asObj(node);
  if (!obj) return "";
  if (typeof obj.simpleText === "string") return obj.simpleText;
  const runs = asArr(obj.runs);
  return runs
    .map((r) => {
      const ro = asObj(r);
      return typeof ro?.text === "string" ? ro.text : "";
    })
    .join("")
    .trim();
}

function pickBestThumbnail(node: unknown): string | null {
  const list = asArr(node)
    .map((item) => asObj(item))
    .filter((item): item is JsonObj => item !== null && typeof item.url === "string");
  if (list.length === 0) return null;

  let best = list[0]!;
  let bestScore = -1;
  for (const t of list) {
    const w = typeof t.width === "number" ? t.width : 0;
    const h = typeof t.height === "number" ? t.height : 0;
    const squareBonus = w > 0 && w === h ? 10_000_000 : 0;
    const score = squareBonus + w * h;
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  const url = typeof best.url === "string" ? best.url : null;
  return url ? upgradeHdCoverUrl(url) : null;
}

function extractThumbnails(item: JsonObj): string | null {
  const direct = asObj(asObj(asObj(item.thumbnail)?.musicThumbnailRenderer)?.thumbnail);
  if (direct) return pickBestThumbnail(direct.thumbnails);
  const tr = asObj(asObj(asObj(item.thumbnailRenderer)?.musicThumbnailRenderer)?.thumbnail);
  if (tr) return pickBestThumbnail(tr.thumbnails);
  const fallback = walkCollect(item, "musicThumbnailRenderer", 1)[0];
  if (fallback) {
    return pickBestThumbnail(asObj(fallback.thumbnail)?.thumbnails);
  }
  return null;
}

function parseDurationText(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+(?::\d{2}){1,2}$/.test(trimmed)) return null;
  const parts = trimmed.split(":").map(Number);
  if (parts.length === 2) {
    return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  }
  if (parts.length === 3) {
    return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  }
  return null;
}

function parseResponsiveTrack(item: JsonObj): YTMTrackDTO | null {
  const playlistData = asObj(item.playlistItemData);
  const overlayPlay = asObj(
    asObj(asObj(asObj(item.overlay)?.musicItemThumbnailOverlayRenderer)?.content)
      ?.musicPlayButtonRenderer
  );
  const overlayNav = asObj(asObj(overlayPlay?.playNavigationEndpoint)?.watchEndpoint);

  const flexColumns = asArr(item.flexColumns);
  const col0 = asObj(asObj(flexColumns[0])?.musicResponsiveListItemFlexColumnRenderer);
  const col1 = asObj(asObj(flexColumns[1])?.musicResponsiveListItemFlexColumnRenderer);
  const col2 = asObj(asObj(flexColumns[2])?.musicResponsiveListItemFlexColumnRenderer);

  const firstRun0 = asObj(asArr(asObj(col0?.text)?.runs)[0]);
  const titleNav = asObj(asObj(firstRun0?.navigationEndpoint)?.watchEndpoint);

  const videoId =
    (typeof playlistData?.videoId === "string" ? playlistData.videoId : null) ??
    (typeof overlayNav?.videoId === "string" ? overlayNav.videoId : null) ??
    (typeof titleNav?.videoId === "string" ? titleNav.videoId : null);

  if (!videoId) return null;

  const title = runsToText(col0?.text) || "Unknown Track";
  const metaRuns = asArr(asObj(col1?.text)?.runs)
    .map((r) => asObj(r))
    .filter((r): r is JsonObj => r !== null && typeof r.text === "string")
    .map((r) => String(r.text).trim())
    .filter((txt) => txt && txt !== "•" && txt !== "·");

  const cleanedMeta: string[] = [];
  let duration: number | null = null;
  for (const token of metaRuns) {
    if (/^(song|video|single|ep|album)$/i.test(token)) continue;
    const dur = parseDurationText(token);
    if (dur !== null) {
      duration = dur;
      continue;
    }
    if (/^\d[\d.,]*[KMB]?\s+plays$/i.test(token)) continue;
    cleanedMeta.push(token);
  }

  const fixedColumns = asArr(item.fixedColumns);
  if (duration === null && fixedColumns.length > 0) {
    const fc0 = asObj(asObj(fixedColumns[0])?.musicResponsiveListItemFixedColumnRenderer);
    duration = parseDurationText(runsToText(fc0?.text));
  }

  const artist = cleanedMeta[0] ?? "YouTube Music";
  const albumFromCol2 = runsToText(col2?.text);
  const album = albumFromCol2 || cleanedMeta[1] || "YouTube Music";
  const badges = walkCollect(item, "musicInlineBadgeRenderer", 3);
  const isExplicit = badges.some(
    (b) => asObj(b.icon)?.iconType === "MUSIC_EXPLICIT_BADGE"
  );

  return {
    video_id: videoId,
    title,
    artist,
    album,
    duration,
    cover_url: extractThumbnails(item),
    is_explicit: isExplicit,
  };
}

function parseTwoRowItem(item: JsonObj): {
  track?: YTMTrackDTO;
  playlist?: { playlist_id: string; title: string; subtitle?: string | null; cover_url?: string | null };
} {
  const title = runsToText(item.title);
  const subtitle = runsToText(item.subtitle);
  const coverUrl = extractThumbnails(item);
  const nav = asObj(item.navigationEndpoint);
  const watchEp = asObj(nav?.watchEndpoint);
  const browseEp = asObj(nav?.browseEndpoint);

  if (typeof watchEp?.videoId === "string") {
    return {
      track: {
        video_id: watchEp.videoId,
        title: title || "Unknown Track",
        artist: subtitle.split("•")[0]?.trim() || "YouTube Music",
        album: "YouTube Music",
        duration: null,
        cover_url: coverUrl,
        is_explicit: false,
      },
    };
  }

  const browseId = typeof browseEp?.browseId === "string" ? browseEp.browseId : "";
  if (browseId.startsWith("VL")) {
    return {
      playlist: {
        playlist_id: browseId.slice(2),
        title: title || "Playlist",
        subtitle: subtitle || null,
        cover_url: coverUrl,
      },
    };
  }
  if (browseId.startsWith("MPREb_") || browseId.startsWith("OLAK")) {
    return {
      playlist: {
        playlist_id: browseId,
        title: title || "Album",
        subtitle: subtitle || null,
        cover_url: coverUrl,
      },
    };
  }
  return {};
}

function parseShelvesFromBrowse(root: unknown): YTMHomeShelfDTO[] {
  const shelves: YTMHomeShelfDTO[] = [];
  const shelfNodes = [
    ...walkCollect(root, "musicCarouselShelfRenderer", 12),
    ...walkCollect(root, "musicShelfRenderer", 8),
  ];

  for (const shelf of shelfNodes) {
    const header =
      asObj(asObj(shelf.header)?.musicCarouselShelfBasicHeaderRenderer) ??
      asObj(shelf.header);
    const title = runsToText(header?.title) || runsToText(shelf.title) || "Recommended";
    const tracks: YTMTrackDTO[] = [];
    const playlists: YTMHomeShelfDTO["playlists"] = [];

    for (const rawItem of asArr(shelf.contents).slice(0, 24)) {
      const obj = asObj(rawItem);
      if (!obj) continue;
      const listItem = asObj(obj.musicResponsiveListItemRenderer);
      if (listItem) {
        const t = parseResponsiveTrack(listItem);
        if (t) tracks.push(t);
        continue;
      }
      const twoRow = asObj(obj.musicTwoRowItemRenderer);
      if (twoRow) {
        const parsed = parseTwoRowItem(twoRow);
        if (parsed.track) tracks.push(parsed.track);
        else if (parsed.playlist) playlists.push(parsed.playlist);
      }
    }

    if (tracks.length > 0 || playlists.length > 0) {
      shelves.push({ title, tracks, playlists });
    }
  }
  return shelves;
}

function normalizePlaylistBrowseId(rawId: string): string {
  const trimmed = rawId.trim();
  if (trimmed === "LM" || trimmed === "VLLM") return "VLLM";
  if (
    trimmed.startsWith("VL") ||
    trimmed.startsWith("MPREb_") ||
    trimmed.startsWith("FEmusic_")
  ) {
    return trimmed;
  }
  return `VL${trimmed}`;
}

function extractStreamExpiry(url: string, fallbackSeconds = 14400): number {
  const now = Date.now();
  try {
    const parsed = new URL(url);
    const exp = parsed.searchParams.get("expire");
    if (exp) {
      const expMs = Number(exp) * 1000;
      if (Number.isFinite(expMs) && expMs > now) {
        return Math.min(now + fallbackSeconds * 1000, expMs - 60_000);
      }
    }
  } catch {
    // Fallback TTL
  }
  return now + fallbackSeconds * 1000;
}

function formatAudioQualityLabel(
  mimeType: string,
  bitrate?: number,
  itag?: number
): string {
  const lower = mimeType.toLowerCase();
  const codec = lower.includes("opus")
    ? "OPUS"
    : lower.includes("mp4a")
      ? "AAC"
      : "AUDIO";
  const kbps =
    bitrate && bitrate > 0
      ? Math.round(bitrate / 1000)
      : itag === 141 || itag === 774
        ? 256
        : itag === 251
          ? 160
          : itag === 140
            ? 128
            : 0;
  return kbps > 0 ? `${codec} ${kbps}kbps` : codec;
}

const IOS_MUSIC_UA =
  "com.google.ios.youtubemusic/7.04 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const ANDROID_MUSIC_UA =
  "com.google.android.apps.youtube.music/7.03.52 (Linux; U; Android 14) gzip";

async function probeStreamReachable(url: string, userAgent: string): Promise<boolean> {
  try {
    const midRes = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": userAgent,
        Range: "bytes=262144-262145",
      },
    });
    // 206 (reachable), 200 (full), or 416 (track shorter than 256KB) are valid; 403/404 are blocked.
    return midRes.status === 200 || midRes.status === 206 || midRes.status === 416;
  } catch {
    return false;
  }
}

export function extractSpotifyEmbedTarget(rawUrl: string): {
  type: "playlist" | "album" | "track";
  id: string;
} | null {
  const match = rawUrl
    .trim()
    .match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|track)\/([a-zA-Z0-9]+)/i);
  if (!match?.[1] || !match?.[2]) return null;
  return {
    type: match[1].toLowerCase() as "playlist" | "album" | "track",
    id: match[2],
  };
}

function parsePanelVideo(item: JsonObj): YTMTrackDTO | null {
  const videoId = typeof item.videoId === "string" ? item.videoId : null;
  if (!videoId) return null;
  const title = runsToText(item.title) || "Unknown Track";
  const bylineRuns = asArr(asObj(item.longBylineText ?? item.shortBylineText)?.runs)
    .map((r) => asObj(r))
    .filter((r): r is JsonObj => r !== null && typeof r.text === "string")
    .map((r) => String(r.text).trim())
    .filter((txt) => txt && txt !== "•" && txt !== "·");
  const artist = bylineRuns[0] ?? "YouTube Music";
  const albumCandidate = bylineRuns[1];
  const album =
    albumCandidate && !/^\d{4}$/.test(albumCandidate) ? albumCandidate : "YouTube Music";
  const duration = parseDurationText(runsToText(item.lengthText));
  const coverUrl = pickBestThumbnail(asObj(item.thumbnail)?.thumbnails);
  return {
    video_id: videoId,
    title,
    artist,
    album,
    duration,
    cover_url: coverUrl,
    is_explicit: false,
  };
}

// ---------------------------------------------------------------------------
// Public Standalone InnerTube Client
// ---------------------------------------------------------------------------
export const ytmDirect = {
  invalidateStream(videoId: string): void {
    for (const key of Array.from(streamCache.keys())) {
      if (key === videoId || key.startsWith(`${videoId}:`)) {
        streamCache.delete(key);
      }
    }
  },

  async connectAccount(
    cookies: string,
    userAgent?: string,
    authUser = "0"
  ): Promise<{ session: YTMDirectSession; status: YTMAuthStatusDTO }> {
    const cleanCookies = cookies.trim();
    const map = parseCookieMap(cleanCookies);
    const sapisid =
      map["__Secure-3PAPISID"] || map["SAPISID"] || map["__Secure-1PAPISID"];
    const hasSession =
      Boolean(sapisid) &&
      ["SID", "__Secure-3PSID", "HSID", "SSID"].some((k) => Boolean(map[k]));

    if (!hasSession || !sapisid) {
      throw new Error("Please finish signing into your Google account first.");
    }

    const candidate: YTMDirectSession = {
      cookies: cleanCookies,
      userAgent: userAgent?.trim() || DEFAULT_WEB_UA,
      authUser: authUser || "0",
      accountLabel: "Google Account",
      updatedAt: new Date().toISOString(),
    };

    const res = await postWebRemix("/youtubei/v1/account/account_menu", {}, candidate);
    const headerNode = walkCollect(res, "activeAccountHeaderRenderer", 1)[0];
    if (!headerNode) {
      throw new Error("Could not verify your YouTube Music session. Please sign in again.");
    }

    const accountLabel =
      runsToText(headerNode.accountName) ||
      runsToText(headerNode.email) ||
      "YouTube Music Account";

    const finalSession: YTMDirectSession = {
      ...candidate,
      accountLabel,
      updatedAt: new Date().toISOString(),
    };

    return {
      session: finalSession,
      status: {
        connected: true,
        account_label: accountLabel,
        updated_at: finalSession.updatedAt,
      },
    };
  },

  async searchSongs(
    query: string,
    limit = 20,
    session?: YTMDirectSession | null
  ): Promise<YTMTrackDTO[]> {
    const data = await postWebRemix(
      "/youtubei/v1/search",
      {
        query: query.trim(),
        params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D",
      },
      session
    );

    const rows = walkCollect(data, "musicResponsiveListItemRenderer", limit * 2);
    const tracks: YTMTrackDTO[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const parsed = parseResponsiveTrack(row);
      if (parsed && !seen.has(parsed.video_id)) {
        seen.add(parsed.video_id);
        tracks.push(parsed);
        if (tracks.length >= limit) break;
      }
    }
    return tracks;
  },

  async getHomeHub(session?: YTMDirectSession | null): Promise<YTMHomeHubDTO> {
    const [homeRes, chartsRes, moodsRes] = await Promise.all([
      postWebRemix("/youtubei/v1/browse", { browseId: "FEmusic_home" }, session).catch(
        () => ({})
      ),
      postWebRemix("/youtubei/v1/browse", { browseId: "FEmusic_charts" }, session).catch(
        () => ({})
      ),
      postWebRemix("/youtubei/v1/browse", { browseId: "FEmusic_moods_and_genres" }, session).catch(
        () => ({})
      ),
    ]);

    const homeShelves = parseShelvesFromBrowse(homeRes);
    const chartShelves = parseShelvesFromBrowse(chartsRes);

    const shelves: YTMHomeShelfDTO[] = [...homeShelves];
    const seenTitles = new Set(homeShelves.map((s) => s.title.toLowerCase()));
    const homeTrackCount = homeShelves.reduce((acc, s) => acc + s.tracks.length, 0);

    // Ensure regional playable songs are always present (especially logged-out US/global feeds)
    if (!session || homeTrackCount < 8) {
      for (const cs of chartShelves) {
        const key = cs.title.toLowerCase();
        if (!seenTitles.has(key) && (cs.tracks.length > 0 || cs.playlists.length > 0)) {
          seenTitles.add(key);
          shelves.push(cs);
        }
      }
    }

    const moods: { title: string; params: string }[] = [];
    const seenParams = new Set<string>();
    for (const btn of walkCollect(moodsRes, "musicNavigationButtonRenderer", 24)) {
      const title = runsToText(btn.buttonText);
      const browseEp = asObj(asObj(btn.clickCommand)?.browseEndpoint);
      const params = typeof browseEp?.params === "string" ? browseEp.params : "";
      if (title && params && !seenParams.has(params)) {
        seenParams.add(params);
        moods.push({ title, params });
      }
    }

    return {
      connected: Boolean(session),
      shelves,
      moods,
    };
  },

  async getMoodPlaylists(
    params: string,
    session?: YTMDirectSession | null
  ): Promise<YTMPlaylistSummaryDTO[]> {
    const res = await postWebRemix(
      "/youtubei/v1/browse",
      { browseId: "FEmusic_moods_and_genres", params },
      session
    );

    const out: YTMPlaylistSummaryDTO[] = [];
    const seen = new Set<string>();
    for (const item of walkCollect(res, "musicTwoRowItemRenderer", 30)) {
      const parsed = parseTwoRowItem(item);
      if (parsed.playlist && !seen.has(parsed.playlist.playlist_id)) {
        seen.add(parsed.playlist.playlist_id);
        out.push({
          ...parsed.playlist,
          track_count: null,
          auto_mirror: false,
        });
      }
    }
    return out;
  },

  async getUserLibrary(session?: YTMDirectSession | null): Promise<YTMLibraryDTO> {
    if (!session) {
      return {
        connected: false,
        playlists: [],
        liked_songs: [],
        subscribed_artists: [],
      };
    }

    const [plRes, albumRes, likedRes] = await Promise.all([
      postWebRemix("/youtubei/v1/browse", { browseId: "FEmusic_liked_playlists" }, session).catch(
        () => ({})
      ),
      postWebRemix("/youtubei/v1/browse", { browseId: "FEmusic_liked_albums" }, session).catch(
        () => ({})
      ),
      postWebRemix("/youtubei/v1/browse", { browseId: "VLLM" }, session).catch(() => ({})),
    ]);

    const playlists: YTMPlaylistSummaryDTO[] = [];
    const seenPl = new Set<string>();
    for (const source of [plRes, albumRes]) {
      for (const two of walkCollect(source, "musicTwoRowItemRenderer", 60)) {
        const parsed = parseTwoRowItem(two);
        if (parsed.playlist && !seenPl.has(parsed.playlist.playlist_id)) {
          seenPl.add(parsed.playlist.playlist_id);
          playlists.push({
            ...parsed.playlist,
            track_count: null,
            auto_mirror: false,
          });
        }
      }
    }

    const likedSongs: YTMTrackDTO[] = [];
    const seenVid = new Set<string>();
    for (const row of walkCollect(likedRes, "musicResponsiveListItemRenderer", 80)) {
      const track = parseResponsiveTrack(row);
      if (track && !seenVid.has(track.video_id)) {
        seenVid.add(track.video_id);
        likedSongs.push(track);
      }
    }

    return {
      connected: true,
      playlists,
      liked_songs: likedSongs,
      subscribed_artists: [],
    };
  },

  async getPlaylistDetail(
    playlistId: string,
    session?: YTMDirectSession | null
  ): Promise<YTMPlaylistDetailDTO> {
    const browseId = normalizePlaylistBrowseId(playlistId);
    const res = await postWebRemix("/youtubei/v1/browse", { browseId }, session);

    const header =
      walkCollect(res, "musicResponsiveHeaderRenderer", 1)[0] ??
      walkCollect(res, "musicDetailHeaderRenderer", 1)[0] ??
      null;

    const headerCover = header ? extractThumbnails(header) : null;
    const headerTitle = (header ? runsToText(header.title) : "") || "YouTube Music Playlist";

    const tracks: YTMTrackDTO[] = [];
    const seen = new Set<string>();
    for (const row of walkCollect(res, "musicResponsiveListItemRenderer", 200)) {
      const parsed = parseResponsiveTrack(row);
      if (parsed && !seen.has(parsed.video_id)) {
        seen.add(parsed.video_id);
        if (!parsed.cover_url && headerCover) {
          parsed.cover_url = headerCover;
        }
        tracks.push(parsed);
      }
    }

    const cleanId = browseId.startsWith("VL") ? browseId.slice(2) : browseId;
    return {
      playlist_id: cleanId,
      title: headerTitle,
      description: header ? runsToText(header.description) || null : null,
      cover_url: headerCover ?? tracks[0]?.cover_url ?? null,
      track_count: tracks.length,
      auto_mirror: false,
      last_synced_at: null,
      tracks,
    };
  },

  async rateSong(
    videoId: string,
    rating: "LIKE" | "DISLIKE" | "INDIFFERENT",
    session?: YTMDirectSession | null
  ): Promise<void> {
    if (!session) return;
    const endpoint =
      rating === "LIKE"
        ? "/youtubei/v1/like/like"
        : rating === "DISLIKE"
          ? "/youtubei/v1/like/dislike"
          : "/youtubei/v1/like/removelike";
    await postWebRemix(endpoint, { target: { videoId } }, session);
  },

  async getWatchNextRadio(
    videoId: string,
    session?: YTMDirectSession | null,
    limit = 16
  ): Promise<YTMTrackDTO[]> {
    const data = await postWebRemix(
      "/youtubei/v1/next",
      {
        videoId,
        playlistId: `RDAMVM${videoId}`,
      },
      session
    );
    const items = walkCollect(data, "playlistPanelVideoRenderer", limit * 2);
    const out: YTMTrackDTO[] = [];
    const seen = new Set<string>([videoId]);
    for (const item of items) {
      const parsed = parsePanelVideo(item);
      if (parsed && !seen.has(parsed.video_id)) {
        seen.add(parsed.video_id);
        out.push(parsed);
        if (out.length >= limit) break;
      }
    }
    return out;
  },

  async importSpotifyPlaylist(
    rawUrl: string,
    session?: YTMDirectSession | null,
    onProgress?: (matched: number, total: number, currentTitle: string) => void
  ): Promise<YTMPlaylistDetailDTO> {
    const target = extractSpotifyEmbedTarget(rawUrl);
    if (!target) {
      throw new Error("Paste a valid Spotify playlist, album, or track URL.");
    }

    const embedUrl = `https://open.spotify.com/embed/${target.type}/${target.id}`;
    const res = await axios.get<string>(embedUrl, {
      headers: { "User-Agent": DEFAULT_WEB_UA },
      timeout: 12000,
    });
    const match = res.data.match(
      /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
    );
    if (!match?.[1]) {
      throw new Error("Could not read Spotify playlist metadata.");
    }

    const nextData = JSON.parse(match[1]) as JsonObj;
    const entity = asObj(
      asObj(asObj(asObj(nextData.props)?.pageProps)?.state)?.data
    )?.entity;
    const entityObj = asObj(entity);
    const title =
      (typeof entityObj?.name === "string" ? entityObj.name : null) ||
      (typeof entityObj?.title === "string" ? entityObj.title : null) ||
      "Imported Spotify Playlist";

    const rawTracks = asArr(entityObj?.trackList);
    if (rawTracks.length === 0 && target.type === "track" && entityObj) {
      rawTracks.push(entityObj);
    }

    const queries = rawTracks
      .map((item) => asObj(item))
      .filter((item): item is JsonObj => item !== null)
      .map((item) => {
        const trackTitle = typeof item.title === "string" ? item.title : "";
        const rawArtists = typeof item.subtitle === "string" ? item.subtitle : "";
        const cleanArtists = rawArtists.replace(/\u00a0/g, " ").split(",")[0]?.trim() ?? "";
        return {
          title: trackTitle,
          query: `${trackTitle} ${cleanArtists}`.trim(),
        };
      })
      .filter((q) => q.query.length > 0)
      .slice(0, 60);

    const matched: (YTMTrackDTO | null)[] = new Array(queries.length).fill(null);
    let cursor = 0;
    let doneCount = 0;
    const workers = Math.min(4, Math.max(1, queries.length));

    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (cursor < queries.length) {
          const idx = cursor++;
          const q = queries[idx];
          if (!q) continue;
          try {
            const hits = await this.searchSongs(q.query, 1, session);
            matched[idx] = hits[0] ?? null;
          } catch {
            matched[idx] = null;
          }
          doneCount += 1;
          onProgress?.(doneCount, queries.length, q.title);
        }
      })
    );

    const tracks: YTMTrackDTO[] = [];
    const seenVid = new Set<string>();
    for (const item of matched) {
      if (item && !seenVid.has(item.video_id)) {
        seenVid.add(item.video_id);
        tracks.push(item);
      }
    }

    return {
      playlist_id: `spotify_${target.id}`,
      title,
      description: `Imported ${tracks.length} of ${queries.length} tracks from Spotify`,
      cover_url: tracks[0]?.cover_url ?? null,
      track_count: tracks.length,
      auto_mirror: false,
      last_synced_at: null,
      tracks,
    };
  },

  async resolveAudioStream(
    videoId: string,
    quality: YTMAudioQuality = "auto",
    session?: YTMDirectSession | null
  ): Promise<ResolvedYtmAudioStream> {
    const startedAt = Date.now();
    const cacheKey = `${videoId}:${quality}:${session ? "auth" : "anon"}`;
    const cached = streamCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      telemetry.track({
        type: "ytm_resolve",
        client: cached.clientUsed ?? "CACHE",
        latency_ms: Math.max(1, Date.now() - startedAt),
        bitrate_kbps: cached.bitrateKbps,
        codec: cached.codec,
        quality,
        cache_hit: true,
        success: true,
      });
      return {
        url: cached.url,
        headers: cached.headers,
        mimeType: cached.mimeType,
        qualityLabel: cached.qualityLabel,
        contentLength: cached.contentLength,
        loudnessDb: cached.loudnessDb,
        durationSeconds: cached.durationSeconds,
        expiresAt: cached.expiresAt,
        clientUsed: cached.clientUsed,
        bitrateKbps: cached.bitrateKbps,
        codec: cached.codec,
        isPremium: cached.isPremium,
      };
    }

    const visitorData = await getVisitorData();
    const { hl, gl } = detectUserRegion();

    const attempts: {
      endpoint: string;
      ua: string;
      headers?: Record<string, string>;
      client: Record<string, unknown>;
    }[] = [];

    if (session?.cookies && quality !== "saver") {
      const authHeaders = buildWebRemixHeaders(session);
      attempts.push(
        {
          endpoint: `${YTM_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
          ua: ANDROID_MUSIC_UA,
          headers: {
            ...authHeaders,
            "User-Agent": ANDROID_MUSIC_UA,
          },
          client: {
            clientName: "ANDROID_MUSIC",
            clientVersion: "7.03.52",
            androidSdkVersion: 34,
            osName: "Android",
            osVersion: "14",
            hl,
            gl,
            ...(visitorData ? { visitorData } : {}),
          },
        },
        {
          endpoint: `${YTM_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
          ua: IOS_MUSIC_UA,
          headers: {
            ...authHeaders,
            "User-Agent": IOS_MUSIC_UA,
          },
          client: {
            clientName: "IOS_MUSIC",
            clientVersion: "7.04",
            deviceMake: "Apple",
            deviceModel: "iPhone16,2",
            osName: "iPhone",
            osVersion: "18.3.2.22D82",
            hl,
            gl,
            ...(visitorData ? { visitorData } : {}),
          },
        }
      );
    }

    attempts.push(
      {
        endpoint: `${YT_WWW_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
        ua: VISIONOS_UA,
        client: {
          clientName: "VISIONOS",
          clientVersion: "1.02",
          deviceMake: "Apple",
          deviceModel: "RealityDevice17,1",
          osName: "visionOS",
          osVersion: "26.5.23O471",
          hl,
          gl,
          ...(visitorData ? { visitorData } : {}),
        },
      },
      {
        endpoint: `${YT_WWW_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
        ua: IOS_PRODUCER_UA,
        client: {
          clientName: "IOS_PRODUCER",
          clientVersion: "0.147.945",
          deviceMake: "Apple",
          deviceModel: "iPhone16,2",
          osName: "iPhone",
          osVersion: "18.3.2.22D82",
          hl,
          gl,
          ...(visitorData ? { visitorData } : {}),
        },
      },
      {
        endpoint: `${YT_WWW_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
        ua: ANDROID_VR_UA,
        client: {
          clientName: "ANDROID_VR",
          clientVersion: "1.60.19",
          deviceMake: "Oculus",
          deviceModel: "Quest 3",
          androidSdkVersion: 32,
          osName: "Android",
          osVersion: "12L",
          hl,
          gl,
          ...(visitorData ? { visitorData } : {}),
        },
      }
    );

    for (const attempt of attempts) {
      try {
        const res = await axios.post<JsonObj>(
          attempt.endpoint,
          {
            context: { client: attempt.client },
            videoId,
          },
          {
            headers: {
              "User-Agent": attempt.ua,
              "Content-Type": "application/json",
              ...(visitorData ? { "X-Goog-Visitor-Id": visitorData } : {}),
              ...(attempt.headers ?? {}),
            },
            timeout: 12000,
          }
        );

        const videoDetails = asObj(res.data.videoDetails);
        const detailDuration = Number(videoDetails?.lengthSeconds);
        const audioConfig = asObj(asObj(res.data.playerConfig)?.audioConfig);
        const rawLoudness = Number(audioConfig?.loudnessDb);
        const loudnessDb = Number.isFinite(rawLoudness) ? rawLoudness : undefined;

        const streamingData = asObj(res.data.streamingData);
        const adaptive = asArr(streamingData?.adaptiveFormats)
          .map((f) => asObj(f))
          .filter(
            (f): f is JsonObj =>
              f !== null &&
              typeof f.url === "string" &&
              typeof f.mimeType === "string" &&
              f.mimeType.startsWith("audio/")
          );

        if (adaptive.length === 0) continue;

        let pool: JsonObj[];
        if (quality === "saver") {
          pool = [...adaptive].sort((a, b) => {
            const ba = typeof a.bitrate === "number" ? a.bitrate : 999999;
            const bb = typeof b.bitrate === "number" ? b.bitrate : 999999;
            return ba - bb;
          });
        } else if (Platform.OS === "android") {
          // Prefer Premium 256kbps (itag 774/141) first, then Opus (251) > AAC (140)
          const opusFormats = adaptive.filter((f) =>
            String(f.mimeType).toLowerCase().includes("opus")
          );
          const mp4Formats = adaptive.filter((f) =>
            String(f.mimeType).startsWith("audio/mp4")
          );
          pool = [...opusFormats, ...mp4Formats];
          if (pool.length === 0) pool = [...adaptive];
          pool.sort((a, b) => {
            const ba = typeof a.bitrate === "number" ? a.bitrate : 0;
            const bb = typeof b.bitrate === "number" ? b.bitrate : 0;
            // If bitrate differs noticeably (>25kbps, e.g. 256k Premium vs 160k free), prefer higher bitrate
            if (Math.abs(bb - ba) > 25000) return bb - ba;
            const aOpus = String(a.mimeType).toLowerCase().includes("opus") ? 1 : 0;
            const bOpus = String(b.mimeType).toLowerCase().includes("opus") ? 1 : 0;
            if (aOpus !== bOpus) return bOpus - aOpus;
            return bb - ba;
          });
        } else {
          // iOS AVPlayer requires audio/mp4 (AAC .m4a): prefers itag 141 (256k) > itag 140 (128k)
          const mp4Formats = adaptive.filter((f) =>
            String(f.mimeType).startsWith("audio/mp4")
          );
          pool = mp4Formats.length > 0 ? mp4Formats : [...adaptive];
          pool.sort((a, b) => {
            const ba = typeof a.bitrate === "number" ? a.bitrate : 0;
            const bb = typeof b.bitrate === "number" ? b.bitrate : 0;
            return bb - ba;
          });
        }

        for (const candidate of pool) {
          if (typeof candidate.url !== "string") continue;
          const reachable = await probeStreamReachable(candidate.url, attempt.ua);
          if (!reachable) continue;

          const approxSec = Math.round(Number(candidate.approxDurationMs) / 1000);
          const durationSeconds =
            Number.isFinite(detailDuration) && detailDuration > 0
              ? detailDuration
              : Number.isFinite(approxSec) && approxSec > 0
                ? approxSec
                : undefined;
          const rawLen = Number(candidate.contentLength);
          const contentLength =
            Number.isFinite(rawLen) && rawLen > 0 ? rawLen : undefined;
          const mimeType = String(candidate.mimeType ?? "audio/mp4");
          const bitrate = typeof candidate.bitrate === "number" ? candidate.bitrate : undefined;
          const itag = typeof candidate.itag === "number" ? candidate.itag : undefined;
          const qualityLabel = formatAudioQualityLabel(mimeType, bitrate, itag);
          const bitrateKbps = bitrate ? Math.round(bitrate / 1000) : undefined;
          const lowerMime = mimeType.toLowerCase();
          const codec = lowerMime.includes("opus")
            ? "OPUS"
            : lowerMime.includes("mp4a") || lowerMime.includes("mp4")
              ? "AAC"
              : "AUDIO";
          const clientUsed = String(attempt.client.clientName ?? "YTM");
          const isPremium = itag === 141 || itag === 774 || (bitrateKbps !== undefined && bitrateKbps >= 220);

          const entry: CachedStreamEntry = {
            videoId,
            url: candidate.url,
            headers: { "User-Agent": attempt.ua },
            mimeType,
            qualityLabel,
            contentLength,
            loudnessDb,
            durationSeconds,
            expiresAt: extractStreamExpiry(candidate.url),
            clientUsed,
            bitrateKbps,
            codec,
            isPremium,
          };
          streamCache.set(cacheKey, entry);
          if (streamCache.size > 200) {
            const oldestKey = streamCache.keys().next().value;
            if (oldestKey) streamCache.delete(oldestKey);
          }

          telemetry.track({
            type: "ytm_resolve",
            client: clientUsed,
            latency_ms: Math.max(1, Date.now() - startedAt),
            bitrate_kbps: bitrateKbps,
            codec,
            quality,
            cache_hit: false,
            success: true,
          });

          return {
            url: entry.url,
            headers: entry.headers,
            mimeType: entry.mimeType,
            qualityLabel: entry.qualityLabel,
            contentLength: entry.contentLength,
            loudnessDb: entry.loudnessDb,
            durationSeconds: entry.durationSeconds,
            expiresAt: entry.expiresAt,
            clientUsed: entry.clientUsed,
            bitrateKbps: entry.bitrateKbps,
            codec: entry.codec,
            isPremium: entry.isPremium,
          };
        }
      } catch (err) {
        telemetry.track({
          type: "ytm_resolve",
          client: String(attempt.client.clientName ?? "YTM"),
          latency_ms: Math.max(1, Date.now() - startedAt),
          quality,
          cache_hit: false,
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
        // Try next InnerTube client
      }
    }

    telemetry.track({
      type: "ytm_resolve",
      client: "ALL_FAILED",
      latency_ms: Math.max(1, Date.now() - startedAt),
      quality,
      cache_hit: false,
      success: false,
      track_key: `ytm:${videoId}`,
      error: `All clients failed for ${videoId}`,
    });
    throw new Error(`Could not resolve playable audio stream for track ${videoId}`);
  },
};
