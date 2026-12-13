import * as FileSystem from "expo-file-system";
import { downloadChunkedNative } from "../../modules/kuro-audio-fx";
import { resolvePlaybackStream } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { telemetry } from "./telemetry";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import type { DownloadedTrackRecord, UnifiedTrack } from "../types/music";

const OFFLINE_ROOT = `${FileSystem.documentDirectory ?? ""}kuro-offline/`;
const CHUNK_SIZE = 512 * 1024;
const CHUNK_CONCURRENCY = 4;
const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      B64_CHARS[(triplet >> 18) & 0x3f]!,
      B64_CHARS[(triplet >> 12) & 0x3f]!,
      i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f]! : "=",
      i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f]! : "="
    );
  }
  return parts.join("");
}

function safeFileKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_");
}

async function ensureOfflineDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(OFFLINE_ROOT);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(OFFLINE_ROOT, { intermediates: true });
  }
}

async function downloadChunkedFast(
  url: string,
  headers: Record<string, string> | undefined,
  totalBytes: number,
  destUri: string,
  onProgress: (pct: number) => void
): Promise<boolean> {
  // Prefer native multi-threaded Range writer when available (zero JS bridge copies)
  const nativeOk = await downloadChunkedNative({
    url,
    destUri,
    totalBytes,
    headers,
  });
  if (nativeOk) {
    onProgress(0.99);
    return true;
  }

  // Fallback: parallel JS Range chunks written via standard expo-file-system
  try {
    const ranges: { start: number; end: number }[] = [];
    for (let offset = 0; offset < totalBytes; offset += CHUNK_SIZE) {
      ranges.push({
        start: offset,
        end: Math.min(totalBytes - 1, offset + CHUNK_SIZE - 1),
      });
    }

    const parts: Uint8Array[] = new Array(ranges.length);
    let writtenBytes = 0;
    let cursor = 0;

    await Promise.all(
      Array.from({ length: Math.min(CHUNK_CONCURRENCY, ranges.length) }, async () => {
        while (cursor < ranges.length) {
          const idx = cursor++;
          const r = ranges[idx];
          if (!r) continue;
          const res = await fetch(url, {
            method: "GET",
            headers: {
              ...(headers ?? {}),
              Range: `bytes=${r.start}-${r.end}`,
            },
          });
          if (res.status !== 206 && res.status !== 200) {
            throw new Error(`Chunk failed with HTTP ${res.status}`);
          }
          const buf = new Uint8Array(await res.arrayBuffer());
          parts[idx] = buf;
          writtenBytes += buf.byteLength;
          onProgress(Math.min(0.95, writtenBytes / totalBytes));
        }
      })
    );

    const combined = new Uint8Array(writtenBytes);
    let pos = 0;
    for (const part of parts) {
      if (!part) continue;
      combined.set(part, pos);
      pos += part.byteLength;
    }

    await FileSystem.writeAsStringAsync(destUri, uint8ToBase64(combined), {
      encoding: FileSystem.EncodingType.Base64,
    });
    onProgress(0.99);
    return pos > 0;
  } catch {
    await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
    return false;
  }
}

const activeAutoCaches = new Set<string>();

export const offlineManager = {
  async downloadTrack(
    track: UnifiedTrack,
    opts: { isAutoCache?: boolean } = {}
  ): Promise<DownloadedTrackRecord> {
    const existing = useAppStore.getState().downloads[track.key];
    if (existing) {
      const info = await FileSystem.getInfoAsync(existing.localUri);
      if (info.exists) return existing;
    }

    await ensureOfflineDir();
    const stem = safeFileKey(track.key);
    const resolved = await resolvePlaybackStream(track, "original");
    const isWebm = String(resolved.mimeType ?? "").toLowerCase().includes("webm");
    const ext = track.sourceType === "local" ? "audio" : isWebm ? "webm" : "m4a";
    const destUri = `${OFFLINE_ROOT}${stem}.${ext}`;

    useAppStore.getState().setDownloadProgress(track.key, 0.02);
    const dlStartedAt = Date.now();
    let dlEngine = "resumable";

    try {
      let downloadedUri: string | null = null;
      const totalBytes = resolved.contentLength ?? 0;

      if (totalBytes > 0) {
        const fastOk = await downloadChunkedFast(
          resolved.url,
          resolved.headers,
          totalBytes,
          destUri,
          (pct) => useAppStore.getState().setDownloadProgress(track.key, pct)
        );
        if (fastOk) {
          downloadedUri = destUri;
          dlEngine = "native_chunked";
        }
      }

      if (!downloadedUri) {
        const downloadResumable = FileSystem.createDownloadResumable(
          resolved.url,
          destUri,
          resolved.headers ? { headers: resolved.headers } : {},
          (progress) => {
            if (progress.totalBytesExpectedToWrite > 0) {
              const pct = progress.totalBytesWritten / progress.totalBytesExpectedToWrite;
              useAppStore.getState().setDownloadProgress(track.key, Math.min(0.99, pct));
            }
          }
        );

        const result = await downloadResumable.downloadAsync();
        if (!result?.uri) {
          throw new Error("Download returned no file URI");
        }
        downloadedUri = result.uri;
      }

      let coverLocalUri: string | undefined;
      if (track.coverUrl) {
        try {
          const coverDest = `${OFFLINE_ROOT}${stem}_cover.webp`;
          const coverRes = await FileSystem.downloadAsync(track.coverUrl, coverDest);
          coverLocalUri = coverRes.uri;
        } catch {
          // Cover caching failure shouldn't fail audio download
        }
      }

      const fileInfo = await FileSystem.getInfoAsync(downloadedUri);
      const bytes = fileInfo.exists && "size" in fileInfo ? fileInfo.size : 0;

      const updatedDuration =
        resolved.durationSeconds && resolved.durationSeconds > 0 && track.duration <= 0
          ? resolved.durationSeconds
          : track.duration;

      const record: DownloadedTrackRecord = {
        key: track.key,
        accountId: isStandaloneYtm ? "standalone" : getActiveProfile()?.id,
        track: {
          ...track,
          duration: updatedDuration,
          qualityLabel: resolved.qualityLabel ?? track.qualityLabel,
          coverUrl: coverLocalUri ?? track.coverUrl,
          coverThumbUrl: coverLocalUri ?? track.coverThumbUrl,
        },
        localUri: downloadedUri,
        coverLocalUri,
        bytes,
        downloadedAt: new Date().toISOString(),
      };

      useAppStore.getState().addDownloadedTrack(record);
      if (opts.isAutoCache) {
        useAppStore.getState().recordAutoCachedKey(track.key);
        await this.enforceAutoCacheLimit();
      } else {
        useAppStore.getState().removeAutoCachedKey(track.key);
      }
      const elapsedSec = Math.max(0.1, (Date.now() - dlStartedAt) / 1000);
      const mbps = bytes > 0 ? Math.round((bytes / (1024 * 1024) / elapsedSec) * 100) / 100 : 0;
      telemetry.track({
        type: "download",
        success: true,
        engine: dlEngine,
        bytes,
        mbps,
        track_key: track.key,
        title: track.title,
        artist: track.artist,
      });
      return record;
    } catch (err) {
      telemetry.track({
        type: "download",
        success: false,
        engine: dlEngine,
        track_key: track.key,
        title: track.title,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      useAppStore.getState().setDownloadProgress(track.key, null);
    }
  },

  async autoCachePlayedTrack(track: UnifiedTrack): Promise<void> {
    const state = useAppStore.getState();
    if (!state.autoCacheEnabled || state.offlineOnlyMode) return;
    if (state.downloads[track.key] || activeAutoCaches.has(track.key)) return;
    if (!isStandaloneYtm && !getActiveProfile()) return;

    activeAutoCaches.add(track.key);
    try {
      await this.downloadTrack(track, { isAutoCache: true });
    } catch {
      // Background auto-cache failures should never interrupt playback
    } finally {
      activeAutoCaches.delete(track.key);
    }
  },

  async enforceAutoCacheLimit(): Promise<void> {
    const state = useAppStore.getState();
    const maxBytes = Math.max(50, state.autoCacheLimitMb) * 1024 * 1024;
    let totalBytes = Object.values(state.downloads).reduce((sum, d) => sum + d.bytes, 0);
    if (totalBytes <= maxBytes) return;

    const evictable = [...state.autoCachedKeys];
    for (const key of evictable) {
      if (totalBytes <= maxBytes) break;
      const rec = useAppStore.getState().downloads[key];
      if (!rec) {
        useAppStore.getState().removeAutoCachedKey(key);
        continue;
      }
      totalBytes -= rec.bytes;
      await this.removeDownload(key);
      useAppStore.getState().removeAutoCachedKey(key);
    }
  },

  async downloadPlaylist(
    tracks: UnifiedTrack[],
    onProgress?: (
      processed: number,
      total: number,
      completed: number,
      track: UnifiedTrack
    ) => void
  ): Promise<number> {
    let completed = 0;
    let processed = 0;
    let cursor = 0;
    const total = tracks.length;
    const concurrency = Math.min(3, Math.max(1, total));

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < total) {
          const track = tracks[cursor++];
          if (!track) continue;
          try {
            await this.downloadTrack(track);
            completed += 1;
          } catch {
            // Continue downloading remaining tracks
          }
          processed += 1;
          onProgress?.(processed, total, completed, track);
        }
      })
    );
    return completed;
  },

  async removeDownload(key: string): Promise<void> {
    const existing = useAppStore.getState().downloads[key];
    if (existing) {
      await FileSystem.deleteAsync(existing.localUri, { idempotent: true });
      if (existing.coverLocalUri) {
        await FileSystem.deleteAsync(existing.coverLocalUri, { idempotent: true });
      }
    }
    useAppStore.getState().removeDownloadedTrack(key);
    useAppStore.getState().removeAutoCachedKey(key);
  },

  async clearAll(): Promise<void> {
    await FileSystem.deleteAsync(OFFLINE_ROOT, { idempotent: true });
    useAppStore.getState().clearAllDownloads();
  },

  getDownloadsForAccount(accountId?: string | null): DownloadedTrackRecord[] {
    const all = Object.values(useAppStore.getState().downloads);
    if (!accountId) return all;
    return all.filter((item) => !item.accountId || item.accountId === accountId);
  },

  getTotalCacheBytes(): number {
    const downloads = useAppStore.getState().downloads;
    return Object.values(downloads).reduce((acc, item) => acc + item.bytes, 0);
  },
};
