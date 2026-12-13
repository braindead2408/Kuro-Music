import NetInfo from "@react-native-community/netinfo";
import axios from "axios";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { AppState, type AppStateStatus, Platform } from "react-native";
import { APP_VARIANT, TELEMETRY_ENDPOINT_URL } from "../config/variant";
import { getActiveProfile, useAppStore } from "../store/useAppStore";

export interface TelemetryEventPayload {
  event_id?: string;
  type:
    | "play_attempt"
    | "play_start"
    | "play_engaged"
    | "play_complete"
    | "play_skip"
    | "play_error"
    | "ytm_resolve"
    | "download"
    | "search"
    | "lyrics_open"
    | "share_card"
    | "spotify_import"
    | "sponsor_skip"
    | "auto_radio";
  ts?: string;
  client?: string;
  latency_ms?: number;
  bitrate_kbps?: number;
  codec?: string;
  quality?: string;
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
  saved_sec?: number;
}

const HEARTBEAT_INTERVAL_MS = 90_000;
const FLUSH_DEBOUNCE_MS = 12_000;
const MAX_QUEUED_EVENTS = 40;

function generateUuidV4(): string {
  const bytes = new Array<number>(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.map((b) => b.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

function getOrCreateInstallId(): string {
  const store = useAppStore.getState();
  if (store.analyticsInstallId && store.analyticsInstallId.length >= 8) {
    return store.analyticsInstallId;
  }
  const fresh = generateUuidV4();
  store.setAnalyticsInstallId(fresh);
  return fresh;
}

function getTelemetryEndpoint(): string | null {
  const state = useAppStore.getState();
  if (!state.analyticsEnabled) return null;
  if (TELEMETRY_ENDPOINT_URL) return TELEMETRY_ENDPOINT_URL;
  const active = getActiveProfile();
  if (active?.discoveryUrl && active.discoveryUrl.startsWith("http")) {
    return active.discoveryUrl.replace(/\/+$/, "");
  }
  return null;
}

class TelemetryClient {
  private started = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private appStateSub: { remove: () => void } | null = null;
  private queue: TelemetryEventPayload[] = [];
  private flushing = false;

  private currentScreen = "Home";
  private isPlaying = false;
  private activeClient = "";
  private activeCodec = "";
  private activeBitrateKbps = 0;
  private activePremium = false;
  private playStartedAtMs = 0;
  private accumulatedListeningMs = 0;
  private lastFlushAtMs = 0;
  private netType = "unknown";

  start(): void {
    if (this.started) return;
    this.started = true;

    NetInfo.fetch()
      .then((n) => {
        this.netType = n.type || "unknown";
      })
      .catch(() => {});

    // Send initial launch heartbeat cleanly after hydration
    setTimeout(() => {
      this.sendHeartbeat(true).catch(() => {});
    }, 2500);

    this.heartbeatTimer = setInterval(() => {
      if (AppState.currentState === "active") {
        this.sendHeartbeat(false).catch(() => {});
      }
    }, HEARTBEAT_INTERVAL_MS);

    this.appStateSub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") {
        this.sendHeartbeat(false).catch(() => {});
      } else if (nextState === "background" || nextState === "inactive") {
        this.flushListeningClock();
        this.flush(true).catch(() => {});
      }
    });
  }

  stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.appStateSub) {
      this.appStateSub.remove();
      this.appStateSub = null;
    }
    this.started = false;
  }

  setScreen(screen: string): void {
    if (screen && screen !== this.currentScreen) {
      this.currentScreen = screen;
    }
  }

  setPlaybackState(playing: boolean): void {
    if (playing === this.isPlaying) return;
    if (playing) {
      this.playStartedAtMs = Date.now();
    } else {
      this.flushListeningClock();
    }
    this.isPlaying = playing;
  }

  setActiveStreamMeta(meta: {
    client?: string;
    codec?: string;
    bitrateKbps?: number;
    isPremium?: boolean;
  }): void {
    if (meta.client !== undefined) this.activeClient = meta.client;
    if (meta.codec !== undefined) this.activeCodec = meta.codec;
    if (meta.bitrateKbps !== undefined) this.activeBitrateKbps = meta.bitrateKbps;
    if (meta.isPremium !== undefined) this.activePremium = meta.isPremium;
  }

  private flushListeningClock(): void {
    if (this.isPlaying && this.playStartedAtMs > 0) {
      const now = Date.now();
      const delta = Math.max(0, Math.min(300_000, now - this.playStartedAtMs));
      this.accumulatedListeningMs += delta;
      this.playStartedAtMs = now;
    }
  }

  track(event: TelemetryEventPayload): void {
    if (!getTelemetryEndpoint()) return;
    if (this.queue.length >= MAX_QUEUED_EVENTS) {
      this.queue.shift();
    }
    this.queue.push({
      ...event,
      event_id: event.event_id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      ts: event.ts ?? new Date().toISOString(),
    });

    if (this.queue.length >= 6) {
      this.flush(false).catch(() => {});
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flush(false).catch(() => {});
      }, FLUSH_DEBOUNCE_MS);
    }
  }

  private async buildHeartbeatPayload(): Promise<Record<string, unknown>> {
    this.flushListeningClock();
    const secDelta = Math.round(this.accumulatedListeningMs / 1000);
    this.accumulatedListeningMs = 0;

    try {
      const net = await NetInfo.fetch();
      this.netType = net.type || this.netType;
    } catch {
      // keep last known net type
    }

    const state = useAppStore.getState();
    const downloadsList = Object.values(state.downloads);
    const offlineBytes = downloadsList.reduce((acc, d) => acc + (d.bytes || 0), 0);

    return {
      variant: APP_VARIANT,
      platform: Platform.OS,
      app_version: Constants.expoConfig?.version ?? "1.0.0",
      ota_channel: Updates.channel || "embedded",
      os_version: String(Platform.Version ?? ""),
      device_model: Constants.deviceName ? String(Constants.deviceName).slice(0, 32) : "",
      net_type: this.netType,
      is_playing: this.isPlaying,
      screen: this.currentScreen,
      ytm_signed_in: Boolean(state.ytmSession || state.ytmConnected),
      ytm_premium: this.activePremium,
      quality_preset: state.ytmAudioQuality,
      bitrate_kbps: this.activeBitrateKbps,
      codec: this.activeCodec,
      client_used: this.activeClient,
      eq_enabled: state.eqEnabled,
      eq_preset: state.eqPreset,
      crossfade_enabled: state.crossfadeEnabled,
      sponsorblock_enabled: state.sponsorBlockEnabled,
      auto_radio_enabled: state.autoRadioEnabled,
      theme_id: state.themeId,
      offline_tracks_count: downloadsList.length,
      offline_mb: Math.round((offlineBytes / (1024 * 1024)) * 10) / 10,
      listening_sec_delta: secDelta,
    };
  }

  async sendHeartbeat(withFlush = true): Promise<void> {
    await this.flush(withFlush, true);
  }

  async flush(force = false, includeHeartbeat = true): Promise<void> {
    const endpoint = getTelemetryEndpoint();
    if (!endpoint || this.flushing) return;
    if (!force && !includeHeartbeat && this.queue.length === 0) return;

    const now = Date.now();
    if (!force && !includeHeartbeat && now - this.lastFlushAtMs < 5000) return;

    this.flushing = true;
    const eventsToSend = this.queue.splice(0, 25);

    try {
      const installId = getOrCreateInstallId();
      const heartbeat = includeHeartbeat ? await this.buildHeartbeatPayload() : undefined;
      if (!heartbeat && eventsToSend.length === 0) return;

      await axios.post(
        `${endpoint}/_telemetry/ingest`,
        {
          install_id: installId,
          heartbeat,
          events: eventsToSend,
        },
        { timeout: 5500 }
      );
      this.lastFlushAtMs = Date.now();
    } catch {
      // Put critical events back if queue has room, without blocking app UX
      if (this.queue.length + eventsToSend.length <= MAX_QUEUED_EVENTS) {
        this.queue.unshift(...eventsToSend.slice(-10));
      }
    } finally {
      this.flushing = false;
    }
  }
}

export const telemetry = new TelemetryClient();
