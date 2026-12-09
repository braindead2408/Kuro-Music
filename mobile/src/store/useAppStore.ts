import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { AmbientPalette, AppThemeId } from "../theme/tokens";
import type {
  DownloadedTrackRecord,
  JamRoomState,
  QualityPreset,
  ServerProfile,
  UnifiedTrack,
} from "../types/music";

interface AppState {
  profiles: ServerProfile[];
  activeProfileId: string | null;

  wifiQuality: QualityPreset;
  cellularQuality: QualityPreset;
  offlineOnlyMode: boolean;

  crossfadeEnabled: boolean;
  crossfadeSeconds: number;

  themeId: AppThemeId;
  dynamicAlbumGlow: boolean;

  ytmConnected: boolean;
  ytmAccountLabel: string | null;

  downloads: Record<string, DownloadedTrackRecord>;
  downloadProgress: Record<string, number>;

  // Live player & Jam state mirrored for UI responsiveness
  currentTrack: UnifiedTrack | null;
  queue: UnifiedTrack[];
  ambientPalette: AmbientPalette;
  isNowPlayingOpen: boolean;
  jamRoom: JamRoomState | null;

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
  setCrossfade: (enabled: boolean, seconds: number) => void;
  setThemeId: (themeId: AppThemeId) => void;
  setDynamicAlbumGlow: (enabled: boolean) => void;
  setYtmAuthState: (connected: boolean, label?: string | null) => void;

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
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      profiles: [],
      activeProfileId: null,
      wifiQuality: "original",
      cellularQuality: "medium",
      offlineOnlyMode: false,

      crossfadeEnabled: true,
      crossfadeSeconds: 4,

      themeId: "obsidian",
      dynamicAlbumGlow: true,

      ytmConnected: false,
      ytmAccountLabel: null,

      downloads: {},
      downloadProgress: {},

      currentTrack: null,
      queue: [],
      ambientPalette: { primary: "#8B5CF6", secondary: "#1E1B4B" },
      isNowPlayingOpen: false,
      jamRoom: null,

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
      setCrossfade: (crossfadeEnabled, seconds) =>
        set({
          crossfadeEnabled,
          crossfadeSeconds: Math.min(12, Math.max(1, Math.round(seconds))),
        }),
      setThemeId: (themeId) => set({ themeId }),
      setDynamicAlbumGlow: (dynamicAlbumGlow) => set({ dynamicAlbumGlow }),
      setYtmAuthState: (ytmConnected, ytmAccountLabel = null) =>
        set({ ytmConnected, ytmAccountLabel }),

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
        crossfadeEnabled: state.crossfadeEnabled,
        crossfadeSeconds: state.crossfadeSeconds,
        themeId: state.themeId,
        dynamicAlbumGlow: state.dynamicAlbumGlow,
        ytmConnected: state.ytmConnected,
        ytmAccountLabel: state.ytmAccountLabel,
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
