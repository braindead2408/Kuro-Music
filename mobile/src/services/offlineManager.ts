import * as FileSystem from "expo-file-system";
import { resolvePlaybackStream } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import type { DownloadedTrackRecord, UnifiedTrack } from "../types/music";

const OFFLINE_ROOT = `${FileSystem.documentDirectory ?? ""}kuro-offline/`;

function safeFileKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_");
}

async function ensureOfflineDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(OFFLINE_ROOT);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(OFFLINE_ROOT, { intermediates: true });
  }
}

export const offlineManager = {
  async downloadTrack(track: UnifiedTrack): Promise<DownloadedTrackRecord> {
    const existing = useAppStore.getState().downloads[track.key];
    if (existing) {
      const info = await FileSystem.getInfoAsync(existing.localUri);
      if (info.exists) return existing;
    }

    await ensureOfflineDir();
    const stem = safeFileKey(track.key);
    const ext = track.sourceType === "local" ? "audio" : "m4a";
    const destUri = `${OFFLINE_ROOT}${stem}.${ext}`;
    const resolved = await resolvePlaybackStream(track, "original");

    useAppStore.getState().setDownloadProgress(track.key, 0.01);

    try {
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

      const fileInfo = await FileSystem.getInfoAsync(result.uri);
      const bytes = fileInfo.exists && "size" in fileInfo ? fileInfo.size : 0;

      const record: DownloadedTrackRecord = {
        key: track.key,
        accountId: isStandaloneYtm ? "standalone" : getActiveProfile()?.id,
        track: {
          ...track,
          coverUrl: coverLocalUri ?? track.coverUrl,
          coverThumbUrl: coverLocalUri ?? track.coverThumbUrl,
        },
        localUri: result.uri,
        coverLocalUri,
        bytes,
        downloadedAt: new Date().toISOString(),
      };

      useAppStore.getState().addDownloadedTrack(record);
      return record;
    } finally {
      useAppStore.getState().setDownloadProgress(track.key, null);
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
    const total = tracks.length;
    for (const track of tracks) {
      try {
        await this.downloadTrack(track);
        completed += 1;
      } catch {
        // Continue downloading remaining tracks
      }
      processed += 1;
      onProgress?.(processed, total, completed, track);
    }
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
