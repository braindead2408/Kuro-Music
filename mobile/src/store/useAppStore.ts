import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { AmbientPalette, AppThemeId } from "../theme/tokens";
import type { YTMDirectSession } from "../services/ytmDirect";
import type { TrackManageOptions } from "../services/trackActions";
import type {
  DownloadedTrackRecord,
  JamRoomState,
  QualityPreset,
  ServerProfile,
  UnifiedTrack,
} from "../types/music";

export type YTMAudioQuality = "auto" | "high" | "saver";
export type EqPresetId = "flat" | "bass" | "studio" | "vocal" | "midnight" | "custom";

export interface LocalPlaylistRecord {
  id: string;
  name: string;
  tracks: UnifiedTrack[];
  createdAt: string;
}

interface AppState {
  profiles: ServerProfile[];
  activeProfileId: string | null;

  wifiQuality: QualityPreset;
  cellularQuality: QualityPreset;
  offlineOnlyMode: boolean;

  ytmAudioQuality: YTMAudioQuality;
  sponsorBlockEnabled: boolean;
  autoRadioEnabled: boolean;
  volumeNormalizationEnabled: boolean;
  autoCacheEnabled: boolean;
  autoCacheLimitMb: number;
  autoCachedKeys: string[];

  eqEnabled: boolean;
  eqPreset: EqPresetId;
  eqBands: number[];
  bassBoostStrength: number;
  loudnessGainMb: number;

  crossfadeEnabled: boolean;
  crossfadeSeconds: number;

  themeId: AppThemeId;
  dynamicAlbumGlow: boolean;

  ytmConnected: boolean;
  ytmAccountLabel: string | null;
  ytmSession: YTMDirectSession | null;
  ytmOnboardingDismissed: boolean;
  analyticsEnabled: boolean;
  analyticsInstallId: string | null;
  playlistPickerTrack: UnifiedTrack | null;
  trackActionSheet: { track: UnifiedTrack; opts?: TrackManageOptions } | null;

  localPlaylists: LocalPlaylistRecord[];
  localFavorites: Record<string, UnifiedTrack>;
  localHistory: UnifiedTrack[];

  downloads: Record<string, DownloadedTrackRecord>;
  downloadProgress: Record<string, number>;

  // Live player & Jam state mirrored for UI responsiveness
  currentTrack: UnifiedTrack | null;
  queue: UnifiedTrack[];
  ambientPalette: AmbientPalette;
  isNowPlayingOpen: boolean;
  jamRoom: JamRoomState | null;
  sleepTimerEndsAt: number | null; // epoch ms, -1 = end of track, null = off
  loadingTrackKey: string | null;
  toastMessage: string | null;

  // Profile actions
  upsertProfile: (profile: ServerProfile) => void;
  setActiveProfile: (profileId: string | null) => void;
  updateActiveTokens: (accessToken: string, refreshToken: string) => void;
  updateActiveUrl: (url: string) => void;
  removeProfile: (profileId: string) => void;

  // Settings & YTM auth actions
  setWifiQuality: (q: QualityPreset) => void;
  setCellularQuality: (q: QualityPreset) => void;
  setOfflineOnlyMode: (enabled: boolean) => void;
  setYtmAudioQuality: (q: YTMAudioQuality) => void;
  setSponsorBlockEnabled: (enabled: boolean) => void;
  setAutoRadioEnabled: (enabled: boolean) => void;
  setVolumeNormalizationEnabled: (enabled: boolean) => void;
  setAutoCacheEnabled: (enabled: boolean) => void;
  setAutoCacheLimitMb: (mb: number) => void;
  recordAutoCachedKey: (key: string) => void;
  removeAutoCachedKey: (key: string) => void;
  setEqEnabled: (enabled: boolean) => void;
  setEqPreset: (preset: EqPresetId, bands?: number[], bass?: number, loudness?: number) => void;
  setEqBand: (index: number, db: number) => void;
  setBassBoostStrength: (strength: number) => void;
  setLoudnessGainMb: (mb: number) => void;
  setSleepTimerEndsAt: (endsAt: number | null) => void;
  setCrossfade: (enabled: boolean, seconds: number) => void;
  setThemeId: (themeId: AppThemeId) => void;
  setDynamicAlbumGlow: (enabled: boolean) => void;
  setYtmAuthState: (connected: boolean, label?: string | null) => void;
  setYtmSession: (session: YTMDirectSession | null) => void;
  setYtmOnboardingDismissed: (dismissed: boolean) => void;
  setAnalyticsEnabled: (enabled: boolean) => void;
  setAnalyticsInstallId: (id: string) => void;
  setPlaylistPickerTrack: (track: UnifiedTrack | null) => void;
  setTrackActionSheet: (
    payload: { track: UnifiedTrack; opts?: TrackManageOptions } | null
  ) => void;
  updateTrackDuration: (key: string, duration: number) => void;

  // Standalone local library actions
  createLocalPlaylist: (name: string) => LocalPlaylistRecord;
  addTrackToLocalPlaylist: (playlistId: string, track: UnifiedTrack) => void;
  removeTrackFromLocalPlaylist: (playlistId: string, trackKey: string) => void;
  deleteLocalPlaylist: (playlistId: string) => void;
  toggleLocalFavorite: (track: UnifiedTrack) => boolean;
  recordLocalPlay: (track: UnifiedTrack) => void;

  // Offline download actions
  setDownloadProgress: (key: string, progress: number | null) => void;
  addDownloadedTrack: (record: DownloadedTrackRecord) => void;
  removeDownloadedTrack: (key: string) => void;
  clearAllDownloads: () => void;

  // Player & Jam UI actions
  setCurrentTrack: (track: UnifiedTrack | null) => void;
  setQueue: (tracks: UnifiedTrack[]) => void;
  setAmbientPalette: (palette: AmbientPalette) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setJamRoom: (room: JamRoomState | null) => void;
  setLoadingTrackKey: (key: string | null) => void;
  showToast: (message: string | null) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      profiles: [],
      activeProfileId: null,
      wifiQuality: "original",
      cellularQuality: "medium",
      offlineOnlyMode: false,

      ytmAudioQuality: "auto",
      sponsorBlockEnabled: true,
      autoRadioEnabled: true,
      volumeNormalizationEnabled: true,
      autoCacheEnabled: true,
      autoCacheLimitMb: 500,
      autoCachedKeys: [],

      eqEnabled: false,
      eqPreset: "flat",
      eqBands: [0, 0, 0, 0, 0],
      bassBoostStrength: 0,
      loudnessGainMb: 0,

      crossfadeEnabled: true,
      crossfadeSeconds: 4,

      themeId: "obsidian",
      dynamicAlbumGlow: true,

      ytmConnected: false,
      ytmAccountLabel: null,
      ytmSession: null,
      ytmOnboardingDismissed: false,
      analyticsEnabled: true,
      analyticsInstallId: null,
      playlistPickerTrack: null,
      trackActionSheet: null,

      localPlaylists: [],
      localFavorites: {},
      localHistory: [],

      downloads: {},
      downloadProgress: {},

      currentTrack: null,
      queue: [],
      ambientPalette: { primary: "#8B5CF6", secondary: "#1E1B4B" },
      isNowPlayingOpen: false,
      jamRoom: null,
      sleepTimerEndsAt: null,
      loadingTrackKey: null,
      toastMessage: null,

      upsertProfile: (profile) =>
        set((state) => {
          const exists = state.profiles.some((p) => p.id === profile.id);
          const profiles = exists
            ? state.profiles.map((p) => (p.id === profile.id ? profile : p))
            : [profile, ...state.profiles];
          return { profiles, activeProfileId: profile.id };
        }),

      setActiveProfile: (profileId) => set({ activeProfileId: profileId }),

      updateActiveTokens: (accessToken, refreshToken) =>
        set((state) => {
          if (!state.activeProfileId) return state;
          return {
            profiles: state.profiles.map((p) =>
              p.id === state.activeProfileId
                ? { ...p, accessToken, refreshToken, lastConnectedAt: new Date().toISOString() }
                : p
            ),
          };
        }),

      updateActiveUrl: (url) =>
        set((state) => {
          if (!state.activeProfileId) return state;
          return {
            profiles: state.profiles.map((p) =>
              p.id === state.activeProfileId
                ? { ...p, url, lastConnectedAt: new Date().toISOString() }
                : p
            ),
          };
        }),

      removeProfile: (profileId) =>
        set((state) => {
          const remaining = state.profiles.filter((p) => p.id !== profileId);
          const nextActive =
            state.activeProfileId === profileId ? remaining[0]?.id ?? null : state.activeProfileId;
          return { profiles: remaining, activeProfileId: nextActive };
        }),

      setWifiQuality: (wifiQuality) => set({ wifiQuality }),
      setCellularQuality: (cellularQuality) => set({ cellularQuality }),
      setOfflineOnlyMode: (offlineOnlyMode) => set({ offlineOnlyMode }),
      setYtmAudioQuality: (ytmAudioQuality) => set({ ytmAudioQuality }),
      setSponsorBlockEnabled: (sponsorBlockEnabled) => set({ sponsorBlockEnabled }),
      setAutoRadioEnabled: (autoRadioEnabled) => set({ autoRadioEnabled }),
      setVolumeNormalizationEnabled: (volumeNormalizationEnabled) =>
        set({ volumeNormalizationEnabled }),
      setAutoCacheEnabled: (autoCacheEnabled) => set({ autoCacheEnabled }),
      setAutoCacheLimitMb: (autoCacheLimitMb) => set({ autoCacheLimitMb }),
      recordAutoCachedKey: (key) =>
        set((state) => ({
          autoCachedKeys: [...state.autoCachedKeys.filter((k) => k !== key), key],
        })),
      removeAutoCachedKey: (key) =>
        set((state) => ({
          autoCachedKeys: state.autoCachedKeys.filter((k) => k !== key),
        })),
      setEqEnabled: (eqEnabled) => set({ eqEnabled }),
      setEqPreset: (eqPreset, bands, bass, loudness) =>
        set((state) => ({
          eqPreset,
          ...(bands ? { eqBands: bands } : {}),
          ...(bass !== undefined ? { bassBoostStrength: bass } : {}),
          ...(loudness !== undefined ? { loudnessGainMb: loudness } : {}),
          eqEnabled: eqPreset === "flat" ? state.eqEnabled : true,
        })),
      setEqBand: (index, db) =>
        set((state) => {
          const next = [...state.eqBands];
          next[index] = Math.max(-12, Math.min(12, db));
          return { eqBands: next, eqPreset: "custom", eqEnabled: true };
        }),
      setBassBoostStrength: (bassBoostStrength) =>
        set({
          bassBoostStrength: Math.max(0, Math.min(1000, bassBoostStrength)),
          eqEnabled: true,
        }),
      setLoudnessGainMb: (loudnessGainMb) =>
        set({
          loudnessGainMb: Math.max(0, Math.min(1500, loudnessGainMb)),
          eqEnabled: true,
        }),
      setSleepTimerEndsAt: (sleepTimerEndsAt) => set({ sleepTimerEndsAt }),
      setCrossfade: (crossfadeEnabled, seconds) =>
        set({
          crossfadeEnabled,
          crossfadeSeconds: Math.min(12, Math.max(1, Math.round(seconds))),
        }),
      setThemeId: (themeId) => set({ themeId }),
      setDynamicAlbumGlow: (dynamicAlbumGlow) => set({ dynamicAlbumGlow }),
      setYtmAuthState: (ytmConnected, ytmAccountLabel = null) =>
        set({ ytmConnected, ytmAccountLabel }),
      setYtmSession: (ytmSession) =>
        set((state) => ({
          ytmSession,
          ytmConnected: Boolean(ytmSession),
          ytmAccountLabel: ytmSession?.accountLabel ?? null,
          ytmOnboardingDismissed: ytmSession ? true : state.ytmOnboardingDismissed,
        })),
      setYtmOnboardingDismissed: (ytmOnboardingDismissed) =>
        set({ ytmOnboardingDismissed }),
      setPlaylistPickerTrack: (playlistPickerTrack) => set({ playlistPickerTrack }),
      setTrackActionSheet: (trackActionSheet) => set({ trackActionSheet }),
      updateTrackDuration: (key, duration) =>
        set((state) => ({
          currentTrack:
            state.currentTrack?.key === key && state.currentTrack.duration <= 0
              ? { ...state.currentTrack, duration }
              : state.currentTrack,
          queue: state.queue.map((t) =>
            t.key === key && t.duration <= 0 ? { ...t, duration } : t
          ),
        })),

      createLocalPlaylist: (name) => {
        const record: LocalPlaylistRecord = {
          id: `local-pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: name.trim(),
          tracks: [],
          createdAt: new Date().toISOString(),
        };
        set((state) => ({ localPlaylists: [record, ...state.localPlaylists] }));
        return record;
      },

      addTrackToLocalPlaylist: (playlistId, track) =>
        set((state) => ({
          localPlaylists: state.localPlaylists.map((pl) => {
            if (pl.id !== playlistId) return pl;
            if (pl.tracks.some((t) => t.key === track.key)) return pl;
            return { ...pl, tracks: [...pl.tracks, track] };
          }),
        })),

      removeTrackFromLocalPlaylist: (playlistId, trackKey) =>
        set((state) => ({
          localPlaylists: state.localPlaylists.map((pl) =>
            pl.id === playlistId
              ? { ...pl, tracks: pl.tracks.filter((t) => t.key !== trackKey) }
              : pl
          ),
        })),

      deleteLocalPlaylist: (playlistId) =>
        set((state) => ({
          localPlaylists: state.localPlaylists.filter((pl) => pl.id !== playlistId),
        })),

      toggleLocalFavorite: (track) => {
        let nextFav = false;
        set((state) => {
          const exists = Boolean(state.localFavorites[track.key]);
          const next = { ...state.localFavorites };
          if (exists) {
            delete next[track.key];
            nextFav = false;
          } else {
            next[track.key] = track;
            nextFav = true;
          }
          return { localFavorites: next };
        });
        return nextFav;
      },

      recordLocalPlay: (track) =>
        set((state) => {
          const filtered = state.localHistory.filter((t) => t.key !== track.key);
          return { localHistory: [track, ...filtered].slice(0, 30) };
        }),

      setDownloadProgress: (key, progress) =>
        set((state) => {
          const next = { ...state.downloadProgress };
          if (progress === null) {
            delete next[key];
          } else {
            next[key] = progress;
          }
          return { downloadProgress: next };
        }),

      addDownloadedTrack: (record) =>
        set((state) => ({
          downloads: { ...state.downloads, [record.key]: record },
        })),

      removeDownloadedTrack: (key) =>
        set((state) => {
          const next = { ...state.downloads };
          delete next[key];
          return { downloads: next };
        }),

      clearAllDownloads: () => set({ downloads: {}, downloadProgress: {} }),

      setCurrentTrack: (currentTrack) => set({ currentTrack }),
      setQueue: (queue) => set({ queue }),
      setAmbientPalette: (ambientPalette) => set({ ambientPalette }),
      setNowPlayingOpen: (isNowPlayingOpen) => set({ isNowPlayingOpen }),
      setJamRoom: (jamRoom) => set({ jamRoom }),
      setLoadingTrackKey: (loadingTrackKey) => set({ loadingTrackKey }),
      showToast: (toastMessage) => set({ toastMessage }),
      setAnalyticsEnabled: (analyticsEnabled) => set({ analyticsEnabled }),
      setAnalyticsInstallId: (analyticsInstallId) => set({ analyticsInstallId }),
    }),
    {
      name: "kuro-music-store-v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        profiles: state.profiles,
        activeProfileId: state.activeProfileId,
        wifiQuality: state.wifiQuality,
        cellularQuality: state.cellularQuality,
        offlineOnlyMode: state.offlineOnlyMode,
        ytmAudioQuality: state.ytmAudioQuality,
        sponsorBlockEnabled: state.sponsorBlockEnabled,
        autoRadioEnabled: state.autoRadioEnabled,
        volumeNormalizationEnabled: state.volumeNormalizationEnabled,
        autoCacheEnabled: state.autoCacheEnabled,
        autoCacheLimitMb: state.autoCacheLimitMb,
        autoCachedKeys: state.autoCachedKeys,
        eqEnabled: state.eqEnabled,
        eqPreset: state.eqPreset,
        eqBands: state.eqBands,
        bassBoostStrength: state.bassBoostStrength,
        loudnessGainMb: state.loudnessGainMb,
        crossfadeEnabled: state.crossfadeEnabled,
        crossfadeSeconds: state.crossfadeSeconds,
        themeId: state.themeId,
        dynamicAlbumGlow: state.dynamicAlbumGlow,
        ytmConnected: state.ytmConnected,
        ytmAccountLabel: state.ytmAccountLabel,
        ytmSession: state.ytmSession,
        ytmOnboardingDismissed: state.ytmOnboardingDismissed,
        analyticsEnabled: state.analyticsEnabled,
        analyticsInstallId: state.analyticsInstallId,
        localPlaylists: state.localPlaylists,
        localFavorites: state.localFavorites,
        localHistory: state.localHistory,
        downloads: state.downloads,
      }),
    }
  )
);

export function getActiveProfile(): ServerProfile | null {
  const { profiles, activeProfileId } = useAppStore.getState();
  if (!activeProfileId) return null;
  return profiles.find((p) => p.id === activeProfileId) ?? null;
}
