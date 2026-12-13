import NetInfo from "@react-native-community/netinfo";
import TrackPlayer, {
  AndroidAudioContentType,
  AppKilledPlaybackBehavior,
  Capability,
  Event,
  IOSCategory,
  IOSCategoryMode,
  RepeatMode,
  Track,
} from "react-native-track-player";
import { kuroApi, resolvePlaybackStream } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { useAppStore } from "../store/useAppStore";
import { extractAmbientPalette } from "../theme/tokens";
import type { QualityPreset, UnifiedTrack } from "../types/music";

let playerInitialized = false;
let crossfadeTimer: ReturnType<typeof setInterval> | null = null;
let lastRampedTrackKey: string | null = null;

function startCrossfadeWatcher(): void {
  if (crossfadeTimer) return;
  crossfadeTimer = setInterval(async () => {
    const { crossfadeEnabled, crossfadeSeconds, currentTrack } = useAppStore.getState();
    if (!crossfadeEnabled || !currentTrack) {
      await TrackPlayer.setVolume(1.0).catch(() => {});
      return;
    }
    try {
      const prog = await TrackPlayer.getProgress();
      if (prog.duration <= crossfadeSeconds + 1) return;
      const remaining = prog.duration - prog.position;

      // Smooth fade-out at track tail
      if (remaining > 0 && remaining <= crossfadeSeconds) {
        const vol = Math.max(0.12, remaining / crossfadeSeconds);
        await TrackPlayer.setVolume(vol);
        lastRampedTrackKey = currentTrack.key;
      } else if (prog.position < crossfadeSeconds && lastRampedTrackKey && lastRampedTrackKey !== currentTrack.key) {
        // Smooth fade-in on newly transitioned track
        const vol = Math.min(1.0, Math.max(0.2, prog.position / Math.min(2.5, crossfadeSeconds)));
        await TrackPlayer.setVolume(vol);
        if (vol >= 0.99) {
          lastRampedTrackKey = null;
        }
      } else {
        await TrackPlayer.setVolume(1.0);
      }
    } catch {
      // Ignore transient player state errors
    }
  }, 250);
}

export async function PlaybackService(): Promise<void> {
  TrackPlayer.addEventListener(Event.RemotePlay, () => TrackPlayer.play());
  TrackPlayer.addEventListener(Event.RemotePause, () => TrackPlayer.pause());
  TrackPlayer.addEventListener(Event.RemoteNext, () => TrackPlayer.skipToNext());
  TrackPlayer.addEventListener(Event.RemotePrevious, () => TrackPlayer.skipToPrevious());
  TrackPlayer.addEventListener(Event.RemoteSeek, ({ position }) => TrackPlayer.seekTo(position));
  TrackPlayer.addEventListener(Event.RemoteDuck, async ({ paused, permanent }) => {
    if (permanent) {
      await TrackPlayer.pause();
    } else if (paused) {
      await TrackPlayer.setVolume(0.25);
    } else {
      await TrackPlayer.setVolume(1.0);
    }
  });
}

async function resolveQualityForConnection(): Promise<QualityPreset> {
  const { wifiQuality, cellularQuality } = useAppStore.getState();
  try {
    const net = await NetInfo.fetch();
    if (net.type === "cellular") return cellularQuality;
  } catch {
    // Default to Wi-Fi preset
  }
  return wifiQuality;
}

async function toRNTPTrackAsync(
  track: UnifiedTrack,
  quality: QualityPreset
): Promise<Track | null> {
  const downloaded = useAppStore.getState().downloads[track.key];
  if (downloaded?.localUri) {
    return {
      id: track.key,
      url: downloaded.localUri,
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: downloaded.coverLocalUri ?? track.coverUrl ?? undefined,
      duration: track.duration > 0 ? track.duration : undefined,
      kuroTrack: track,
    } as Track & { kuroTrack: UnifiedTrack };
  }

  try {
    const resolved = await resolvePlaybackStream(track, quality);
    return {
      id: track.key,
      url: resolved.url,
      headers: resolved.headers,
      userAgent: resolved.userAgent,
      contentType: resolved.contentType,
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.coverUrl ?? undefined,
      duration: track.duration > 0 ? track.duration : undefined,
      kuroTrack: track,
    } as Track & { kuroTrack: UnifiedTrack };
  } catch {
    return null;
  }
}

async function resolveTracksBatch(
  tracks: UnifiedTrack[],
  quality: QualityPreset
): Promise<(Track | null)[]> {
  if (!isStandaloneYtm) {
    return Promise.all(tracks.map((t) => toRNTPTrackAsync(t, quality)));
  }
  const results: (Track | null)[] = new Array(tracks.length).fill(null);
  let cursor = 0;
  const workerCount = Math.min(5, tracks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < tracks.length) {
        const idx = cursor++;
        const t = tracks[idx];
        if (t) {
          results[idx] = await toRNTPTrackAsync(t, quality);
        }
      }
    })
  );
  return results;
}

export const audioPlayer = {
  async setup(): Promise<void> {
    if (playerInitialized) return;
    try {
      await TrackPlayer.setupPlayer({
        autoHandleInterruptions: true,
        iosCategory: IOSCategory.Playback,
        iosCategoryMode: IOSCategoryMode.Default,
        androidAudioContentType: AndroidAudioContentType.Music,
      });
      await TrackPlayer.updateOptions({
        android: {
          appKilledPlaybackBehavior: AppKilledPlaybackBehavior.ContinuePlayback,
        },
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
          Capability.SkipToPrevious,
          Capability.SeekTo,
        ],
        compactCapabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
        ],
        progressUpdateEventInterval: 1,
      });
      await TrackPlayer.setRepeatMode(RepeatMode.Off);
      startCrossfadeWatcher();
      playerInitialized = true;
    } catch (err) {
      // Handle already-initialized player safely on fast refresh
      if (String(err).includes("already been initialized")) {
        playerInitialized = true;
      } else {
        throw err;
      }
    }
  },

  async playQueue(tracks: UnifiedTrack[], startIndex = 0): Promise<void> {
    if (tracks.length === 0) return;
    await this.setup();
    const quality = await resolveQualityForConnection();
    const resolved = await resolveTracksBatch(tracks, quality);

    const rntpTracks: Track[] = [];
    const validUnified: UnifiedTrack[] = [];
    let mappedStartIndex = 0;

    resolved.forEach((rt, idx) => {
      const ut = tracks[idx];
      if (!rt || !ut) return;
      if (idx === startIndex) {
        mappedStartIndex = rntpTracks.length;
      }
      rntpTracks.push(rt);
      validUnified.push(ut);
    });

    if (rntpTracks.length === 0) return;

    await TrackPlayer.reset();
    await TrackPlayer.add(rntpTracks);
    if (mappedStartIndex > 0 && mappedStartIndex < rntpTracks.length) {
      await TrackPlayer.skip(mappedStartIndex);
    }
    await TrackPlayer.play();

    const active = validUnified[mappedStartIndex] ?? validUnified[0]!;
    useAppStore.getState().setQueue(validUnified);
    await this.syncActiveTrack(active);
  },

  async playSingle(track: UnifiedTrack): Promise<void> {
    await this.playQueue([track], 0);
  },

  async syncActiveTrack(track: UnifiedTrack): Promise<void> {
    const store = useAppStore.getState();
    store.setCurrentTrack(track);
    extractAmbientPalette(track.coverUrl).then((palette) => {
      useAppStore.getState().setAmbientPalette(palette);
    });
    if (!store.offlineOnlyMode) {
      kuroApi.recordPlay(track).catch(() => {});
    }
  },

  async skipToQueueIndex(index: number): Promise<void> {
    const queue = useAppStore.getState().queue;
    const target = queue[index];
    if (!target) return;
    await TrackPlayer.skip(index);
    await TrackPlayer.play();
    await this.syncActiveTrack(target);
  },

  async togglePlayPause(currentlyPlaying: boolean): Promise<void> {
    if (currentlyPlaying) {
      await TrackPlayer.pause();
    } else {
      await TrackPlayer.play();
    }
  },

  async seekTo(seconds: number): Promise<void> {
    await TrackPlayer.seekTo(Math.max(0, seconds));
  },

  async next(): Promise<void> {
    try {
      await TrackPlayer.skipToNext();
      const idx = await TrackPlayer.getActiveTrackIndex();
      if (idx !== undefined) {
        const nextTrack = useAppStore.getState().queue[idx];
        if (nextTrack) await this.syncActiveTrack(nextTrack);
      }
    } catch {
      // End of queue
    }
  },

  async previous(): Promise<void> {
    try {
      await TrackPlayer.skipToPrevious();
      const idx = await TrackPlayer.getActiveTrackIndex();
      if (idx !== undefined) {
        const prevTrack = useAppStore.getState().queue[idx];
        if (prevTrack) await this.syncActiveTrack(prevTrack);
      }
    } catch {
      await TrackPlayer.seekTo(0);
    }
  },

  async getRepeatMode(): Promise<RepeatMode> {
    try {
      return await TrackPlayer.getRepeatMode();
    } catch {
      return RepeatMode.Off;
    }
  },

  async cycleRepeatMode(): Promise<RepeatMode> {
    const current = await this.getRepeatMode();
    const next =
      current === RepeatMode.Off
        ? RepeatMode.Queue
        : current === RepeatMode.Queue
          ? RepeatMode.Track
          : RepeatMode.Off;
    await TrackPlayer.setRepeatMode(next).catch(() => {});
    return next;
  },

  async shuffleUpcoming(): Promise<void> {
    const { queue, currentTrack } = useAppStore.getState();
    if (queue.length < 2) return;
    const currentIdx = currentTrack
      ? queue.findIndex((t) => t.key === currentTrack.key)
      : 0;
    const active = queue[currentIdx] ?? queue[0];
    const rest = queue.filter((_, i) => i !== currentIdx);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = rest[i]!;
      rest[i] = rest[j]!;
      rest[j] = tmp;
    }
    const reordered = active ? [active, ...rest] : rest;
    await this.playQueue(reordered, 0);
  },
};
