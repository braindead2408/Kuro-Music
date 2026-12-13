import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import { isStandaloneYtm } from "../config/variant";
import { ytmDirect } from "../services/ytmDirect";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import type {
  DownloadJobDTO,
  HealthStatusDTO,
  JamRoomState,
  LyricsPayload,
  PlayHistoryDTO,
  PlaylistDetailDTO,
  PlaylistDTO,
  PlaylistItemDTO,
  QualityPreset,
  ServerTrackDTO,
  SyncedLyricLine,
  UnifiedTrack,
  UserProfile,
  YTMAuthStatusDTO,
  YTMHomeHubDTO,
  YTMLibraryDTO,
  YTMPlaylistDetailDTO,
  YTMPlaylistSummaryDTO,
  YTMTrackDTO,
} from "../types/music";

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
  _discoveryRetried?: boolean;
}

export interface TokenResponseDTO {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: UserProfile;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Default to http:// for local hostnames, IPs, .local, or explicit :port URLs
  const hostPart = trimmed.split("/")[0] ?? "";
  const hostOnly = (hostPart.split(":")[0] ?? "").toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostOnly);
  const isLocalOrPort =
    hostOnly === "localhost" ||
    !hostOnly.includes(".") ||
    hostOnly.endsWith(".local") ||
    hostPart.includes(":");
  return `${isIp || isLocalOrPort ? "http" : "https"}://${trimmed}`;
}

export interface ResolvedServerEndpoint {
  url: string;
  discoveryUrl: string | null;
}

/**
 * Resolves a permanent Cloudflare Workers discovery URL (e.g. *.workers.dev)
 * via GET /endpoint into the live Quick Tunnel URL, or returns direct URLs as-is.
 */
export async function resolveServerEndpoint(rawUrl: string): Promise<ResolvedServerEndpoint> {
  const cleanUrl = normalizeServerUrl(rawUrl);
  if (!cleanUrl) {
    return { url: "", discoveryUrl: null };
  }
  const looksLikeDiscovery = /\.workers\.dev$/i.test(new URL(cleanUrl).hostname);
  if (!looksLikeDiscovery) {
    return { url: cleanUrl, discoveryUrl: null };
  }
  const res = await axios.get<{ url?: string }>(`${cleanUrl}/endpoint`, { timeout: 7000 });
  const target = normalizeServerUrl(res.data?.url ?? "");
  if (!target) {
    throw new Error("Discovery worker returned no active server URL.");
  }
  return { url: target, discoveryUrl: cleanUrl };
}

let discoveryPromise: Promise<string | null> | null = null;

export async function refreshDiscoveryUrl(): Promise<string | null> {
  const profile = getActiveProfile();
  if (!profile?.discoveryUrl) return null;
  if (discoveryPromise) return discoveryPromise;

  discoveryPromise = (async () => {
    try {
      const res = await axios.get<{ url?: string }>(`${profile.discoveryUrl}/endpoint`, {
        timeout: 6000,
      });
      const nextUrl = normalizeServerUrl(res.data?.url ?? "");
      if (nextUrl && nextUrl !== profile.url) {
        useAppStore.getState().updateActiveUrl(nextUrl);
      }
      return nextUrl || null;
    } catch {
      return null;
    } finally {
      discoveryPromise = null;
    }
  })();

  return discoveryPromise;
}

export function upgradeHdCoverUrl(url: string): string {
  if (/googleusercontent\.com|ggpht\.com/i.test(url)) {
    if (url.includes("=")) {
      const idx = url.lastIndexOf("=");
      const suffix = url.slice(idx + 1);
      if (/^[whs]\d+/i.test(suffix)) {
        return `${url.slice(0, idx)}=w1200-h1200-l90-rj`;
      }
    }
    return `${url}=w1200-h1200-l90-rj`;
  }
  return url;
}

export function resolveCoverUrl(
  relativeOrAbsolute?: string | null,
  serverUrl?: string
): string | null {
  if (!relativeOrAbsolute) return null;
  if (/^(https?:|file:)/i.test(relativeOrAbsolute)) {
    return upgradeHdCoverUrl(relativeOrAbsolute);
  }
  const base = serverUrl ?? getActiveProfile()?.url ?? "";
  if (!base) return null;
  return `${base}${relativeOrAbsolute.startsWith("/") ? "" : "/"}${relativeOrAbsolute}`;
}

export function mapServerTrackToUnified(
  dto: ServerTrackDTO,
  serverUrl?: string
): UnifiedTrack {
  return {
    key: `local:${dto.id}`,
    sourceType: "local",
    trackId: dto.id,
    ytmVideoId: dto.ytm_video_id ?? undefined,
    title: dto.title,
    artist: dto.artist,
    album: dto.album,
    duration: dto.duration,
    coverUrl: resolveCoverUrl(dto.cover_url, serverUrl),
    coverThumbUrl: resolveCoverUrl(dto.cover_thumb_url ?? dto.cover_url, serverUrl),
    qualityLabel: dto.quality_label,
    savedTrackId: dto.id,
  };
}

export function mapYTMTrackToUnified(dto: YTMTrackDTO): UnifiedTrack {
  return {
    key: `ytm:${dto.video_id}`,
    sourceType: "ytm",
    ytmVideoId: dto.video_id,
    title: dto.title,
    artist: dto.artist,
    album: dto.album ?? "YouTube Music",
    duration: dto.duration ?? 0,
    coverUrl: dto.cover_url ?? null,
    coverThumbUrl: dto.cover_url ?? null,
    qualityLabel: dto.saved_track_id ? "SAVED LOCAL" : "YT MUSIC",
    savedTrackId: dto.saved_track_id ?? null,
  };
}

export function mapPlaylistItemToUnified(
  item: PlaylistItemDTO,
  serverUrl?: string
): UnifiedTrack {
  const isLocal = item.source_type === "local" && item.track_id;
  return {
    key: isLocal ? `local:${item.track_id}` : `ytm:${item.ytm_video_id}`,
    sourceType: item.source_type,
    trackId: item.track_id ?? undefined,
    ytmVideoId: item.ytm_video_id ?? undefined,
    title: item.title,
    artist: item.artist,
    album: item.album ?? (isLocal ? "Local Library" : "YouTube Music"),
    duration: item.duration ?? 0,
    coverUrl: resolveCoverUrl(item.cover_url, serverUrl),
    coverThumbUrl: resolveCoverUrl(item.cover_url, serverUrl),
    qualityLabel: isLocal ? "LOCAL" : "YT MUSIC",
  };
}

export function buildStreamUrl(track: UnifiedTrack, quality: QualityPreset): string {
  const profile = getActiveProfile();
  if (!profile) {
    throw new Error("No active server profile configured");
  }
  const tokenParam = `token=${encodeURIComponent(profile.accessToken)}`;
  if (track.sourceType === "local" && track.trackId) {
    return `${profile.url}/api/stream/local/${track.trackId}?quality=${quality}&${tokenParam}`;
  }
  if (track.savedTrackId) {
    return `${profile.url}/api/stream/local/${track.savedTrackId}?quality=${quality}&${tokenParam}`;
  }
  if (track.ytmVideoId) {
    return `${profile.url}/api/ytm/stream/${track.ytmVideoId}?${tokenParam}`;
  }
  throw new Error("Track is missing streamable identifier");
}

export interface ResolvedPlaybackStream {
  url: string;
  headers?: Record<string, string>;
  userAgent?: string;
  mimeType?: string;
  qualityLabel?: string;
  contentLength?: number;
  loudnessDb?: number;
  durationSeconds?: number;
  clientUsed?: string;
  bitrateKbps?: number;
  codec?: string;
  isPremium?: boolean;
}

export async function resolvePlaybackStream(
  track: UnifiedTrack,
  quality: QualityPreset
): Promise<ResolvedPlaybackStream> {
  if (isStandaloneYtm) {
    if (!track.ytmVideoId) {
      throw new Error("Track is missing YouTube Music video ID");
    }
    const { ytmAudioQuality, ytmSession } = useAppStore.getState();
    const stream = await ytmDirect.resolveAudioStream(
      track.ytmVideoId,
      ytmAudioQuality,
      ytmSession
    );
    return {
      url: stream.url,
      headers: stream.headers,
      userAgent: stream.headers["User-Agent"],
      mimeType: stream.mimeType,
      qualityLabel: stream.qualityLabel,
      contentLength: stream.contentLength,
      loudnessDb: stream.loudnessDb,
      durationSeconds: stream.durationSeconds,
      clientUsed: stream.clientUsed,
      bitrateKbps: stream.bitrateKbps,
      codec: stream.codec,
      isPremium: stream.isPremium,
    };
  }
  return {
    url: buildStreamUrl(track, quality),
    clientUsed: "LOCAL_SERVER",
  };
}

/**
 * Shared Axios instance with dynamic baseURL and single-flight JWT refresh interceptor.
 */
export const apiClient = axios.create({
  timeout: 20000,
  headers: {
    "Content-Type": "application/json",
  },
});

let refreshPromise: Promise<string | null> | null = null;

async function performTokenRefresh(): Promise<string | null> {
  const profile = getActiveProfile();
  if (!profile?.refreshToken) return null;
  try {
    const res = await axios.post<TokenResponseDTO>(
      `${profile.url}/auth/refresh`,
      { refresh_token: profile.refreshToken },
      { timeout: 15000 }
    );
    useAppStore
      .getState()
      .updateActiveTokens(res.data.access_token, res.data.refresh_token);
    return res.data.access_token;
  } catch {
    return null;
  }
}

apiClient.interceptors.request.use((config) => {
  const profile = getActiveProfile();
  if (profile) {
    if (!config.baseURL) {
      config.baseURL = profile.url;
    }
    if (!config.headers.Authorization && profile.accessToken) {
      config.headers.Authorization = `Bearer ${profile.accessToken}`;
    }
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetryableConfig | undefined;
    const status = error.response?.status;
    if (
      original &&
      !original._discoveryRetried &&
      (!error.response || status === 502 || status === 530) &&
      getActiveProfile()?.discoveryUrl
    ) {
      original._discoveryRetried = true;
      const nextUrl = await refreshDiscoveryUrl();
      if (nextUrl) {
        original.baseURL = nextUrl;
        return apiClient(original);
      }
    }
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes("/auth/")
    ) {
      original._retry = true;
      if (!refreshPromise) {
        refreshPromise = performTokenRefresh().finally(() => {
          refreshPromise = null;
        });
      }
      const nextToken = await refreshPromise;
      if (nextToken) {
        original.headers.Authorization = `Bearer ${nextToken}`;
        return apiClient(original);
      }
    }
    return Promise.reject(error);
  }
);

export const kuroApi = {
  async checkHealth(serverUrl: string): Promise<HealthStatusDTO> {
    const cleanUrl = normalizeServerUrl(serverUrl);
    const res = await axios.get<HealthStatusDTO>(`${cleanUrl}/api/health`, {
      timeout: 8000,
    });
    return res.data;
  },

  async login(serverUrl: string, username: string, password: string): Promise<TokenResponseDTO> {
    const cleanUrl = normalizeServerUrl(serverUrl);
    const res = await axios.post<TokenResponseDTO>(`${cleanUrl}/auth/login`, {
      username,
      password,
    });
    return res.data;
  },

  async register(
    serverUrl: string,
    username: string,
    password: string,
    inviteCode?: string
  ): Promise<TokenResponseDTO> {
    const cleanUrl = normalizeServerUrl(serverUrl);
    const res = await axios.post<TokenResponseDTO>(`${cleanUrl}/auth/register`, {
      username,
      password,
      invite_code: inviteCode?.trim() || undefined,
    });
    return res.data;
  },

  async getHealthAuthenticated(): Promise<HealthStatusDTO> {
    const res = await apiClient.get<HealthStatusDTO>("/api/health");
    return res.data;
  },

  async getLibraryTracks(params?: {
    q?: string;
    sort?: "recent" | "title" | "artist" | "album";
    limit?: number;
    offset?: number;
  }): Promise<UnifiedTrack[]> {
    if (isStandaloneYtm) return [];
    const res = await apiClient.get<ServerTrackDTO[]>("/api/library/tracks", { params });
    const base = getActiveProfile()?.url;
    return res.data.map((t) => mapServerTrackToUnified(t, base));
  },

  async triggerLibraryScan(): Promise<{ scanned: number; indexed: number; removed: number }> {
    const res = await apiClient.post("/api/library/scan");
    return res.data;
  },

  async removeTrackFromServer(
    trackId: string
  ): Promise<{ status: string; track_id: string; file_deleted: boolean }> {
    const res = await apiClient.delete(`/api/library/tracks/${encodeURIComponent(trackId)}`);
    return res.data;
  },

  async refreshTrackHdCover(trackId: string): Promise<UnifiedTrack> {
    const res = await apiClient.post<ServerTrackDTO>(
      `/api/library/tracks/${encodeURIComponent(trackId)}/hd-cover`
    );
    return mapServerTrackToUnified(res.data, getActiveProfile()?.url);
  },

  async refreshAllHdCovers(): Promise<{ checked: number; updated: number }> {
    const res = await apiClient.post<{ checked: number; updated: number }>(
      "/api/library/refresh-hd-covers"
    );
    return res.data;
  },

  async searchYTM(query: string, limit = 20): Promise<UnifiedTrack[]> {
    if (isStandaloneYtm) {
      const items = await ytmDirect.searchSongs(
        query,
        limit,
        useAppStore.getState().ytmSession
      );
      return items.map(mapYTMTrackToUnified);
    }
    const res = await apiClient.get<YTMTrackDTO[]>("/api/ytm/search", {
      params: { q: query, limit },
    });
    return res.data.map(mapYTMTrackToUnified);
  },

  async saveYTMTrackToServer(videoId: string): Promise<DownloadJobDTO> {
    const res = await apiClient.post<DownloadJobDTO>(`/api/ytm/save/${videoId}`);
    return res.data;
  },

  async getYTMJob(jobId: string): Promise<DownloadJobDTO> {
    const res = await apiClient.get<DownloadJobDTO>(`/api/ytm/jobs/${jobId}`);
    return res.data;
  },

  async getPlayHistory(limit = 20): Promise<PlayHistoryDTO[]> {
    if (isStandaloneYtm) {
      const nowIso = new Date().toISOString();
      return useAppStore
        .getState()
        .localHistory.slice(0, limit)
        .map((t, idx) => ({
          id: idx + 1,
          source_type: t.sourceType,
          track_id: t.trackId ?? null,
          ytm_video_id: t.ytmVideoId ?? null,
          title: t.title,
          artist: t.artist,
          album: t.album,
          duration: t.duration,
          cover_url: t.coverUrl ?? null,
          played_at: nowIso,
        }));
    }
    const res = await apiClient.get<PlayHistoryDTO[]>("/api/me/history", {
      params: { limit },
    });
    return res.data;
  },

  async recordPlay(track: UnifiedTrack): Promise<void> {
    if (isStandaloneYtm) {
      useAppStore.getState().recordLocalPlay(track);
      return;
    }
    await apiClient.post("/api/me/history", {
      source_type: track.sourceType,
      track_id: track.trackId ?? null,
      ytm_video_id: track.ytmVideoId ?? null,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      cover_url: track.coverUrl ?? null,
    });
  },

  async toggleFavorite(track: UnifiedTrack): Promise<{ favorited: boolean }> {
    if (isStandaloneYtm) {
      return { favorited: useAppStore.getState().toggleLocalFavorite(track) };
    }
    const res = await apiClient.post<{ favorited: boolean }>("/api/me/favorites/toggle", {
      source_type: track.sourceType,
      track_id: track.trackId ?? null,
      ytm_video_id: track.ytmVideoId ?? null,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      cover_url: track.coverUrl ?? null,
    });
    return res.data;
  },

  async getPlaylists(): Promise<PlaylistDTO[]> {
    if (isStandaloneYtm) {
      return useAppStore.getState().localPlaylists.map((pl) => ({
        id: pl.id,
        user_id: "local",
        name: pl.name,
        description: "Local YouTube Music playlist",
        is_public: false,
        item_count: pl.tracks.length,
        cover_urls: pl.tracks
          .map((t) => t.coverUrl)
          .filter((u): u is string => Boolean(u))
          .slice(0, 4),
        created_at: pl.createdAt,
        updated_at: pl.createdAt,
      }));
    }
    const res = await apiClient.get<PlaylistDTO[]>("/api/me/playlists");
    return res.data;
  },

  async getPlaylistDetail(playlistId: string): Promise<PlaylistDetailDTO> {
    if (isStandaloneYtm) {
      const pl = useAppStore.getState().localPlaylists.find((p) => p.id === playlistId);
      if (!pl) throw new Error("Playlist not found");
      return {
        id: pl.id,
        user_id: "local",
        name: pl.name,
        description: "Local YouTube Music playlist",
        is_public: false,
        item_count: pl.tracks.length,
        cover_urls: pl.tracks
          .map((t) => t.coverUrl)
          .filter((u): u is string => Boolean(u))
          .slice(0, 4),
        created_at: pl.createdAt,
        updated_at: pl.createdAt,
        items: pl.tracks.map((t, idx) => ({
          id: `${pl.id}-${idx}`,
          playlist_id: pl.id,
          position: idx,
          source_type: t.sourceType,
          track_id: t.trackId ?? null,
          ytm_video_id: t.ytmVideoId ?? null,
          title: t.title,
          artist: t.artist,
          album: t.album,
          duration: t.duration,
          cover_url: t.coverUrl ?? null,
          added_at: pl.createdAt,
        })),
      };
    }
    const res = await apiClient.get<PlaylistDetailDTO>(`/api/me/playlists/${playlistId}`);
    return res.data;
  },

  async createPlaylist(name: string, description = ""): Promise<PlaylistDTO> {
    if (isStandaloneYtm) {
      const pl = useAppStore.getState().createLocalPlaylist(name);
      return {
        id: pl.id,
        user_id: "local",
        name: pl.name,
        description: description || "Local YouTube Music playlist",
        is_public: false,
        item_count: 0,
        cover_urls: [],
        created_at: pl.createdAt,
        updated_at: pl.createdAt,
      };
    }
    const res = await apiClient.post<PlaylistDTO>("/api/me/playlists", {
      name,
      description,
    });
    return res.data;
  },

  async addTrackToPlaylist(playlistId: string, track: UnifiedTrack): Promise<void> {
    if (isStandaloneYtm) {
      useAppStore.getState().addTrackToLocalPlaylist(playlistId, track);
      return;
    }
    await apiClient.post(`/api/me/playlists/${playlistId}/items`, {
      source_type: track.sourceType,
      track_id: track.trackId ?? null,
      ytm_video_id: track.ytmVideoId ?? null,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      cover_url: track.coverUrl ?? null,
    });
  },

  async connectYtmAuth(
    cookies: string,
    userAgent?: string,
    authUser = "0"
  ): Promise<YTMAuthStatusDTO> {
    const res = await apiClient.post<YTMAuthStatusDTO>("/api/user/ytm-auth", {
      cookies,
      user_agent: userAgent,
      auth_user: authUser,
    });
    return res.data;
  },

  async getYtmAuthStatus(): Promise<YTMAuthStatusDTO> {
    if (isStandaloneYtm) {
      const s = useAppStore.getState().ytmSession;
      return {
        connected: Boolean(s),
        account_label: s?.accountLabel ?? null,
        updated_at: s?.updatedAt ?? null,
      };
    }
    const res = await apiClient.get<YTMAuthStatusDTO>("/api/user/ytm-auth");
    return res.data;
  },

  async disconnectYtmAuth(): Promise<void> {
    if (isStandaloneYtm) {
      useAppStore.getState().setYtmSession(null);
      return;
    }
    await apiClient.delete("/api/user/ytm-auth");
  },

  async getYtmHome(): Promise<YTMHomeHubDTO> {
    if (isStandaloneYtm) {
      return ytmDirect.getHomeHub(useAppStore.getState().ytmSession);
    }
    const res = await apiClient.get<YTMHomeHubDTO>("/api/ytm/home");
    return res.data;
  },

  async getYtmMoodPlaylists(params: string): Promise<YTMPlaylistSummaryDTO[]> {
    if (isStandaloneYtm) {
      return ytmDirect.getMoodPlaylists(params, useAppStore.getState().ytmSession);
    }
    const res = await apiClient.get<YTMPlaylistSummaryDTO[]>(`/api/ytm/moods/${encodeURIComponent(params)}`);
    return res.data;
  },

  async getYtmLibrary(): Promise<YTMLibraryDTO> {
    if (isStandaloneYtm) {
      return ytmDirect.getUserLibrary(useAppStore.getState().ytmSession);
    }
    const res = await apiClient.get<YTMLibraryDTO>("/api/ytm/library");
    return res.data;
  },

  async getYtmPlaylistDetail(playlistId: string): Promise<YTMPlaylistDetailDTO> {
    if (isStandaloneYtm) {
      return ytmDirect.getPlaylistDetail(playlistId, useAppStore.getState().ytmSession);
    }
    const res = await apiClient.get<YTMPlaylistDetailDTO>(
      `/api/ytm/playlists/${encodeURIComponent(playlistId)}`
    );
    return res.data;
  },

  async toggleYtmPlaylistMirror(
    playlistId: string,
    enabled: boolean,
    title?: string
  ): Promise<{ ytm_playlist_id: string; auto_mirror: boolean; queued_tracks: number }> {
    const res = await apiClient.post(`/api/ytm/playlists/${playlistId}/mirror`, {
      enabled,
      title,
    });
    return res.data;
  },

  async rateYtmSong(
    videoId: string,
    rating: "LIKE" | "DISLIKE" | "INDIFFERENT"
  ): Promise<void> {
    if (isStandaloneYtm) {
      await ytmDirect.rateSong(videoId, rating, useAppStore.getState().ytmSession);
      return;
    }
    await apiClient.post(`/api/ytm/rate/${videoId}`, { rating });
  },

  async getYtmWatchNextRadio(videoId: string, limit = 16): Promise<UnifiedTrack[]> {
    const items = await ytmDirect.getWatchNextRadio(
      videoId,
      isStandaloneYtm ? useAppStore.getState().ytmSession : null,
      limit
    );
    return items.map(mapYTMTrackToUnified);
  },

  async importSpotifyPlaylist(
    url: string,
    onProgress?: (matched: number, total: number, currentTitle: string) => void
  ): Promise<YTMPlaylistDetailDTO> {
    return ytmDirect.importSpotifyPlaylist(
      url,
      isStandaloneYtm ? useAppStore.getState().ytmSession : null,
      onProgress
    );
  },

  async addYtmPlaylistItems(playlistId: string, videoIds: string[]): Promise<void> {
    await apiClient.post(`/api/ytm/playlists/${playlistId}/items`, { video_ids: videoIds });
  },

  async removeYtmPlaylistItems(playlistId: string, videoIds: string[]): Promise<void> {
    await apiClient.delete(`/api/ytm/playlists/${playlistId}/items`, {
      data: { video_ids: videoIds },
    });
  },

  async getTrackLyrics(trackId: string): Promise<string | null> {
    const res = await apiClient.get<{ synced_lrc: string | null }>(
      `/api/library/tracks/${trackId}/lyrics`
    );
    return res.data.synced_lrc;
  },

  async createJamRoom(name: string): Promise<JamRoomState> {
    const res = await apiClient.post<JamRoomState>("/api/jam/rooms", { name });
    return res.data;
  },

  async getJamRoom(roomCode: string): Promise<JamRoomState> {
    const res = await apiClient.get<JamRoomState>(`/api/jam/rooms/${roomCode}`);
    return res.data;
  },
};

function parseLrc(lrc: string): SyncedLyricLine[] {
  const lines: SyncedLyricLine[] = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of lrc.split("\n")) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;
    while ((match = regex.exec(rawLine)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] ?? "0";
      const ms = Number(fracRaw.padEnd(3, "0").slice(0, 3));
      timestamps.push(min * 60_000 + sec * 1_000 + ms);
    }
    const text = rawLine.replace(regex, "").trim();
    if (timestamps.length > 0 && text) {
      for (const timeMs of timestamps) {
        lines.push({ timeMs, text });
      }
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

/**
 * Extracts a YouTube / YouTube Music playlist ID from a URL or raw ID string.
 */
export function extractYtmPlaylistId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const listMatch = trimmed.match(/(?:[?&#]|^)list=([a-zA-Z0-9_-]+)/i);
  let id = listMatch ? listMatch[1] : null;

  if (!id && !/[/:?=&\s]/.test(trimmed) && /^[a-zA-Z0-9_-]{2,}$/.test(trimmed)) {
    id = trimmed;
  }

  if (!id) return null;
  if (id.startsWith("VL") && id.length > 4) {
    id = id.slice(2);
  }
  return id;
}

/**
 * Fetches synced LRC or plain lyrics from LRCLIB (free, open-source).
 */
export async function fetchLyricsFromLRCLIB(
  track: UnifiedTrack
): Promise<LyricsPayload> {
  // Check server-cached LRC first for local/mirrored tracks
  if (track.trackId && !useAppStore.getState().offlineOnlyMode) {
    try {
      const serverLrc = await kuroApi.getTrackLyrics(track.trackId);
      if (serverLrc) {
        const synced = parseLrc(serverLrc);
        return { synced, plain: synced.length ? null : serverLrc };
      }
    } catch {
      // Fallback to LRCLIB
    }
  }

  try {
    const res = await axios.get("https://lrclib.net/api/get", {
      params: {
        track_name: track.title,
        artist_name: track.artist,
        album_name: track.album !== "YouTube Music" ? track.album : undefined,
        duration: track.duration > 0 ? Math.round(track.duration) : undefined,
      },
      timeout: 7000,
    });
    const syncedRaw: string | null = res.data?.syncedLyrics ?? null;
    const plainRaw: string | null = res.data?.plainLyrics ?? null;
    return {
      synced: syncedRaw ? parseLrc(syncedRaw) : [],
      plain: plainRaw,
    };
  } catch {
    return { synced: [], plain: null };
  }
}
