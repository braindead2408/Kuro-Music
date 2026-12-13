import { Alert } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import TrackPlayer, {
  AndroidAudioContentType,
  AppKilledPlaybackBehavior,
  Capability,
  Event,
  IOSCategory,
  IOSCategoryMode,
  RepeatMode,
  State,
  Track,
} from "react-native-track-player";
import { applyNativeEq } from "../../modules/kuro-audio-fx";
import { kuroApi, resolvePlaybackStream } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { offlineManager } from "./offlineManager";
import { fetchMusicSkipSegments, type SkipSegment } from "./sponsorBlock";
import { telemetry } from "./telemetry";
import { ytmDirect } from "./ytmDirect";
import { useAppStore } from "../store/useAppStore";
import { extractAmbientPalette } from "../theme/tokens";
import type { QualityPreset, UnifiedTrack } from "../types/music";

let playerInitialized = false;
let playRequestSeq = 0;
let crossfadeTimer: ReturnType<typeof setInterval> | null = null;
let lastRampedTrackKey: string | null = null;
let activeSkipSegments: SkipSegment[] = [];
let skipCheckedKey: string | null = null;
let lastSkippedBoundary = -1;
let radioSeededForKey: string | null = null;
let sleepStopAfterTrackKey: string | null = null;
let engagedTrackKey: string | null = null;
const trackLoudnessScale = new Map<string, number>();

function computeNormalizationScale(loudnessDb?: number): number {
  if (loudnessDb === undefined || !Number.isFinite(loudnessDb)) return 1.0;
  // Target -14 LUFS/dB integrated loudness; only attenuate hotter tracks so quiet tracks don't clip
  const diff = -14 - loudnessDb;
  if (diff >= 0) return 1.0;
  return Math.max(0.38, Math.min(1.0, Math.pow(10, diff / 20)));
}

export async function syncHardwareEq(): Promise<void> {
  const { eqEnabled, eqBands, bassBoostStrength, loudnessGainMb } = useAppStore.getState();
  await applyNativeEq(eqEnabled, eqBands, bassBoostStrength, loudnessGainMb);
}

function startCrossfadeWatcher(): void {
  if (crossfadeTimer) return;
  crossfadeTimer = setInterval(async () => {
    const {
      crossfadeEnabled,
      crossfadeSeconds,
      currentTrack,
      sponsorBlockEnabled,
      volumeNormalizationEnabled,
      sleepTimerEndsAt,
    } = useAppStore.getState();

    if (!currentTrack) {
      await TrackPlayer.setVolume(1.0).catch(() => {});
      return;
    }

    // 1. Check Sleep Timer expiration & final 10-second gentle fade
    let sleepFactor = 1.0;
    if (typeof sleepTimerEndsAt === "number" && sleepTimerEndsAt > 0) {
      const msLeft = sleepTimerEndsAt - Date.now();
      if (msLeft <= 0) {
        useAppStore.getState().setSleepTimerEndsAt(null);
        await TrackPlayer.pause().catch(() => {});
        await TrackPlayer.setVolume(1.0).catch(() => {});
        return;
      }
      if (msLeft < 10_000) {
        sleepFactor = Math.max(0.05, msLeft / 10_000);
      }
    }

    const normScale = volumeNormalizationEnabled
      ? trackLoudnessScale.get(currentTrack.key) ?? 1.0
      : 1.0;

    try {
      const prog = await TrackPlayer.getProgress();

      // 2. SponsorBlock music_offtopic skip
      if (sponsorBlockEnabled && activeSkipSegments.length > 0) {
        for (const seg of activeSkipSegments) {
          if (
            prog.position >= seg.start &&
            prog.position < seg.end - 0.8 &&
            Math.abs(lastSkippedBoundary - seg.end) > 0.5
          ) {
            lastSkippedBoundary = seg.end;
            const savedSec = Math.max(1, Math.round(seg.end - prog.position));
            telemetry.track({
              type: "sponsor_skip",
              saved_sec: savedSec,
              track_key: currentTrack.key,
            });
            await TrackPlayer.seekTo(seg.end).catch(() => {});
            break;
          }
        }
      }

      // 3. Engaged-listen milestone (>=30s) & Play Completion
      if (prog.position >= 30 && engagedTrackKey !== currentTrack.key) {
        engagedTrackKey = currentTrack.key;
        telemetry.track({
          type: "play_engaged",
          track_key: currentTrack.key,
          title: currentTrack.title,
          artist: currentTrack.artist,
        });
      }

      // 4. Crossfade + Volume Normalization + Sleep Fade
      let fadeFactor = 1.0;
      if (crossfadeEnabled && prog.duration > crossfadeSeconds + 1) {
        const remaining = prog.duration - prog.position;
        if (remaining > 0 && remaining <= crossfadeSeconds) {
          fadeFactor = Math.max(0.12, remaining / crossfadeSeconds);
          lastRampedTrackKey = currentTrack.key;
        } else if (
          prog.position < crossfadeSeconds &&
          lastRampedTrackKey &&
          lastRampedTrackKey !== currentTrack.key
        ) {
          fadeFactor = Math.min(
            1.0,
            Math.max(0.2, prog.position / Math.min(2.5, crossfadeSeconds))
          );
          if (fadeFactor >= 0.99) {
            lastRampedTrackKey = null;
          }
        }
      }

      await TrackPlayer.setVolume(
        Math.max(0.05, Math.min(1.0, normScale * fadeFactor * sleepFactor))
      );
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

interface ResolvedTrackPair {
  rntp: Track;
  unified: UnifiedTrack;
}

async function toRNTPTrackAsync(
  track: UnifiedTrack,
  quality: QualityPreset
): Promise<ResolvedTrackPair | null> {
  const downloaded = useAppStore.getState().downloads[track.key];
  if (downloaded?.localUri) {
    return {
      unified: track,
      rntp: {
        id: track.key,
        url: downloaded.localUri,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: downloaded.coverLocalUri ?? track.coverUrl ?? undefined,
        duration: track.duration > 0 ? track.duration : undefined,
        kuroTrack: track,
      } as Track & { kuroTrack: UnifiedTrack },
    };
  }

  try {
    const resolved = await resolvePlaybackStream(track, quality);
    telemetry.setActiveStreamMeta({
      client: resolved.clientUsed ?? (track.sourceType === "local" ? "LOCAL_SERVER" : "YTM"),
      codec: resolved.codec ?? "",
      bitrateKbps: resolved.bitrateKbps ?? 0,
      isPremium: resolved.isPremium ?? false,
    });
    if (resolved.loudnessDb !== undefined) {
      trackLoudnessScale.set(track.key, computeNormalizationScale(resolved.loudnessDb));
    }
    const updatedDuration =
      resolved.durationSeconds && resolved.durationSeconds > 0 && track.duration <= 0
        ? resolved.durationSeconds
        : track.duration;
    const updatedQuality = resolved.qualityLabel ?? track.qualityLabel;
    const unified: UnifiedTrack =
      updatedDuration !== track.duration || updatedQuality !== track.qualityLabel
        ? { ...track, duration: updatedDuration, qualityLabel: updatedQuality }
        : track;

    return {
      unified,
      rntp: {
        id: unified.key,
        url: resolved.url,
        headers: resolved.headers,
        userAgent: resolved.userAgent,
        title: unified.title,
        artist: unified.artist,
        album: unified.album,
        artwork: unified.coverUrl ?? undefined,
        duration: unified.duration > 0 ? unified.duration : undefined,
        kuroTrack: unified,
      } as Track & { kuroTrack: UnifiedTrack },
    };
  } catch {
    return null;
  }
}

async function resolveTracksBatch(
  tracks: UnifiedTrack[],
  quality: QualityPreset
): Promise<(ResolvedTrackPair | null)[]> {
  if (!isStandaloneYtm) {
    return Promise.all(tracks.map((t) => toRNTPTrackAsync(t, quality)));
  }
  const results: (ResolvedTrackPair | null)[] = new Array(tracks.length).fill(null);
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
      TrackPlayer.addEventListener(Event.PlaybackState, (ev) => {
        telemetry.setPlaybackState(ev.state === State.Playing);
      });
      TrackPlayer.addEventListener(Event.PlaybackQueueEnded, () => {
        const curr = useAppStore.getState().currentTrack;
        if (curr) {
          telemetry.track({
            type: "play_complete",
            track_key: curr.key,
            title: curr.title,
            artist: curr.artist,
          });
        }
        telemetry.setPlaybackState(false);
      });
      TrackPlayer.addEventListener(Event.PlaybackError, (ev) => {
        const curr = useAppStore.getState().currentTrack;
        telemetry.track({
          type: "play_error",
          track_key: curr?.key,
          title: curr?.title,
          artist: curr?.artist,
          error: ev?.message || "RNTP playback error",
        });
        if (isStandaloneYtm && curr?.ytmVideoId) {
          ytmDirect.invalidateStream(curr.ytmVideoId);
        }
      });
      await syncHardwareEq();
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
    const reqId = ++playRequestSeq;
    const safeIdx = Math.max(0, Math.min(startIndex, tracks.length - 1));
    const immediateTrack = tracks[safeIdx];

    if (immediateTrack) {
      telemetry.track({
        type: "play_attempt",
        track_key: immediateTrack.key,
        title: immediateTrack.title,
        artist: immediateTrack.artist,
      });
      const store = useAppStore.getState();
      store.setCurrentTrack(immediateTrack);
      store.setLoadingTrackKey(immediateTrack.key);
      extractAmbientPalette(immediateTrack.coverUrl).then((palette) => {
        if (playRequestSeq === reqId) {
          useAppStore.getState().setAmbientPalette(palette);
        }
      });
    }

    try {
      await this.setup();
      const quality = await resolveQualityForConnection();

      if (isStandaloneYtm) {
        const rotated = [
          ...tracks.slice(safeIdx),
          ...tracks.slice(0, safeIdx),
        ].slice(0, 30);

        const firstTrack = rotated[0];
        if (!firstTrack) return;

        const firstResolved = await toRNTPTrackAsync(firstTrack, quality);
        if (reqId !== playRequestSeq) return;

        if (firstResolved) {
          await TrackPlayer.reset();
          await TrackPlayer.add([firstResolved.rntp]);
          await TrackPlayer.play();
          useAppStore.getState().setLoadingTrackKey(null);
          useAppStore.getState().setQueue([firstResolved.unified]);
          await this.syncActiveTrack(firstResolved.unified);

          if (rotated.length > 1) {
            const rest = await resolveTracksBatch(rotated.slice(1), quality);
            if (reqId !== playRequestSeq) return;
            const validRest = rest.filter((p): p is ResolvedTrackPair => p !== null);
            if (
              validRest.length > 0 &&
              useAppStore.getState().currentTrack?.key === firstResolved.unified.key
            ) {
              await TrackPlayer.add(validRest.map((p) => p.rntp));
              useAppStore
                .getState()
                .setQueue([firstResolved.unified, ...validRest.map((p) => p.unified)]);
            }
          }
          return;
        }

        const fallbackResolved = (await resolveTracksBatch(rotated, quality)).filter(
          (p): p is ResolvedTrackPair => p !== null
        );
        if (reqId !== playRequestSeq) return;
        if (fallbackResolved.length === 0) {
          Alert.alert("Playback Error", "Could not load an audio stream for this track.");
          return;
        }
        await TrackPlayer.reset();
        await TrackPlayer.add(fallbackResolved.map((p) => p.rntp));
        await TrackPlayer.play();
        useAppStore.getState().setLoadingTrackKey(null);
        useAppStore.getState().setQueue(fallbackResolved.map((p) => p.unified));
        await this.syncActiveTrack(fallbackResolved[0]!.unified);
        return;
      }

      const resolved = await resolveTracksBatch(tracks, quality);
      if (reqId !== playRequestSeq) return;
      const rntpTracks: Track[] = [];
      const validUnified: UnifiedTrack[] = [];
      let mappedStartIndex = 0;

      resolved.forEach((pair, idx) => {
        if (!pair) return;
        if (idx === startIndex) {
          mappedStartIndex = rntpTracks.length;
        }
        rntpTracks.push(pair.rntp);
        validUnified.push(pair.unified);
      });

      if (rntpTracks.length === 0) {
        Alert.alert("Playback Error", "Could not play selected track.");
        return;
      }

      await TrackPlayer.reset();
      await TrackPlayer.add(rntpTracks);
      if (mappedStartIndex > 0 && mappedStartIndex < rntpTracks.length) {
        await TrackPlayer.skip(mappedStartIndex);
      }
      await TrackPlayer.play();

      const active = validUnified[mappedStartIndex] ?? validUnified[0]!;
      useAppStore.getState().setLoadingTrackKey(null);
      useAppStore.getState().setQueue(validUnified);
      await this.syncActiveTrack(active);
    } finally {
      if (reqId === playRequestSeq) {
        useAppStore.getState().setLoadingTrackKey(null);
      }
    }
  },

  async playSingle(track: UnifiedTrack): Promise<void> {
    await this.playQueue([track], 0);
  },

  async playNext(track: UnifiedTrack): Promise<boolean> {
    await this.setup();
    const { queue, currentTrack } = useAppStore.getState();
    if (!currentTrack || queue.length === 0) {
      await this.playSingle(track);
      return true;
    }
    const quality = await resolveQualityForConnection();
    const resolved = await toRNTPTrackAsync(track, quality);
    if (!resolved) {
      Alert.alert("Playback Error", "Could not resolve audio stream for Play Next.");
      return false;
    }
    const activeIdx = (await TrackPlayer.getActiveTrackIndex()) ?? 0;
    const insertIdx = Math.min(activeIdx + 1, queue.length);
    await TrackPlayer.add([resolved.rntp], insertIdx);
    const nextQueue = [...queue];
    nextQueue.splice(insertIdx, 0, resolved.unified);
    useAppStore.getState().setQueue(nextQueue);
    useAppStore.getState().showToast(`Playing Next: ${track.title}`);
    return true;
  },

  async addToQueue(track: UnifiedTrack): Promise<boolean> {
    await this.setup();
    const { queue, currentTrack } = useAppStore.getState();
    if (!currentTrack || queue.length === 0) {
      await this.playSingle(track);
      return true;
    }
    const quality = await resolveQualityForConnection();
    const resolved = await toRNTPTrackAsync(track, quality);
    if (!resolved) {
      Alert.alert("Playback Error", "Could not resolve audio stream to add to queue.");
      return false;
    }
    await TrackPlayer.add([resolved.rntp]);
    useAppStore.getState().setQueue([...queue, resolved.unified]);
    useAppStore.getState().showToast(`Added to Queue: ${track.title}`);
    return true;
  },

  setSleepTimer(minutes: number | "end_of_track" | null): void {
    const store = useAppStore.getState();
    if (minutes === null) {
      sleepStopAfterTrackKey = null;
      store.setSleepTimerEndsAt(null);
      return;
    }
    if (minutes === "end_of_track") {
      sleepStopAfterTrackKey = store.currentTrack?.key ?? null;
      store.setSleepTimerEndsAt(-1);
      return;
    }
    sleepStopAfterTrackKey = null;
    store.setSleepTimerEndsAt(Date.now() + minutes * 60_000);
  },

  async syncActiveTrack(track: UnifiedTrack): Promise<void> {
    const store = useAppStore.getState();

    // Honor "End of Track" sleep timer when transitioning away from the marked track
    if (
      store.sleepTimerEndsAt === -1 &&
      sleepStopAfterTrackKey &&
      sleepStopAfterTrackKey !== track.key
    ) {
      sleepStopAfterTrackKey = null;
      store.setSleepTimerEndsAt(null);
      await TrackPlayer.pause().catch(() => {});
    }

    store.setCurrentTrack(track);
    if (engagedTrackKey !== track.key) {
      telemetry.track({
        type: "play_start",
        track_key: track.key,
        title: track.title,
        artist: track.artist,
      });
    }
    extractAmbientPalette(track.coverUrl).then((palette) => {
      useAppStore.getState().setAmbientPalette(palette);
    });
    if (!store.offlineOnlyMode) {
      kuroApi.recordPlay(track).catch(() => {});
      // Auto-cache played tracks in background for subway/offline resilience
      offlineManager.autoCachePlayedTrack(track).catch(() => {});
    }

    // Fetch SponsorBlock music_offtopic skip segments cleanly
    if (skipCheckedKey !== track.key) {
      skipCheckedKey = track.key;
      activeSkipSegments = [];
      lastSkippedBoundary = -1;
      if (store.sponsorBlockEnabled && track.ytmVideoId) {
        fetchMusicSkipSegments(track.ytmVideoId).then((segs) => {
          if (useAppStore.getState().currentTrack?.key !== track.key) return;
          activeSkipSegments = segs;
          const intro = segs.find((s) => s.start < 3.0 && s.end > 3.0);
          if (intro) {
            lastSkippedBoundary = intro.end;
            TrackPlayer.seekTo(intro.end).catch(() => {});
            useAppStore.getState().showToast("Skipped non-music intro");
          }
        });
      }
    }

    // Auto-Radio: when playing a single track or reaching end of queue, append YouTube Music Up Next songs
    if (
      store.autoRadioEnabled &&
      !store.offlineOnlyMode &&
      track.ytmVideoId &&
      radioSeededForKey !== track.key
    ) {
      const idx = store.queue.findIndex((q) => q.key === track.key);
      const nearEnd = idx === -1 || idx >= store.queue.length - 1;
      if (nearEnd) {
        radioSeededForKey = track.key;
        const vid = track.ytmVideoId;
        kuroApi
          .getYtmWatchNextRadio(vid, 10)
          .then(async (candidates) => {
            const latestState = useAppStore.getState();
            if (latestState.currentTrack?.key !== track.key) return;
            const existingKeys = new Set(latestState.queue.map((q) => q.key));
            const fresh = candidates.filter((c) => !existingKeys.has(c.key)).slice(0, 8);
            if (fresh.length === 0) return;

            const quality = await resolveQualityForConnection();
            const resolved = (await resolveTracksBatch(fresh, quality)).filter(
              (p): p is ResolvedTrackPair => p !== null
            );
            if (resolved.length === 0) return;

            const currNow = useAppStore.getState();
            const seenNow = new Set(currNow.queue.map((q) => q.key));
            const toAppend = resolved.filter((p) => !seenNow.has(p.unified.key));
            if (toAppend.length === 0) return;

            telemetry.track({
              type: "auto_radio",
              track_key: track.key,
              title: track.title,
              artist: track.artist,
            });
            await TrackPlayer.add(toAppend.map((p) => p.rntp));
            useAppStore
              .getState()
              .setQueue([...useAppStore.getState().queue, ...toAppend.map((p) => p.unified)]);
          })
          .catch(() => {});
      }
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
      const curr = useAppStore.getState().currentTrack;
      if (curr) {
        telemetry.track({ type: "play_skip", track_key: curr.key, title: curr.title });
      }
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
