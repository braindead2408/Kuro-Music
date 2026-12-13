import React, { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Link2, Radio, Settings } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi, mapYTMTrackToUnified } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { PlaylistLinkCard } from "../components/PlaylistLinkCard";
import { TrackRow } from "../components/TrackRow";
import { YTMPlaylistModal } from "../components/YTMPlaylistModal";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { promptTrackManageActions } from "../services/trackActions";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import { formatBytes, theme, useTheme } from "../theme/tokens";
import type { UnifiedTrack, YTMPlaylistDetailDTO } from "../types/music";

interface LibraryScreenProps {
  onOpenSettings: () => void;
  onOpenJam?: () => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  onOpenSettings,
  onOpenJam,
}) => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const downloads = useAppStore((s) => s.downloads);
  const jamRoom = useAppStore((s) => s.jamRoom);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const localFavorites = useAppStore((s) => s.localFavorites);

  const [tab, setTab] = useState<"server" | "downloaded">(
    offlineOnlyMode ? "downloaded" : "server"
  );
  const [tracks, setTracks] = useState<UnifiedTrack[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [showLinkImporter, setShowLinkImporter] = useState(false);
  const [activePlaylist, setActivePlaylist] = useState<YTMPlaylistDetailDTO | null>(null);
  const [autoDownloadPlaylist, setAutoDownloadPlaylist] = useState(false);

  const loadLibrary = useCallback(async () => {
    if (offlineOnlyMode) return;
    try {
      if (isStandaloneYtm) {
        const lib = await kuroApi.getYtmLibrary().catch(() => null);
        const ytmLiked = (lib?.liked_songs ?? []).map(mapYTMTrackToUnified);
        const localFavs = Object.values(useAppStore.getState().localFavorites);
        const seen = new Set<string>();
        const merged: UnifiedTrack[] = [];
        for (const t of [...localFavs, ...ytmLiked]) {
          if (!seen.has(t.key)) {
            seen.add(t.key);
            merged.push(t);
          }
        }
        setTracks(merged);
      } else {
        const res = await kuroApi.getLibraryTracks({ sort: "title", limit: 150 });
        setTracks(res);
      }
    } catch {
      // Offline fallback
    }
  }, [offlineOnlyMode]);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary, ytmConnected, localFavorites]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadLibrary();
    setRefreshing(false);
  };

  const activeProfile = getActiveProfile();
  const downloadedRecords = Object.values(downloads).filter(
    (r) => !r.accountId || !activeProfile?.id || r.accountId === activeProfile.id
  );
  const downloadedTracks = downloadedRecords.map((r) => r.track);
  const totalBytes = downloadedRecords.reduce((acc, r) => acc + r.bytes, 0);
  const activeList = tab === "downloaded" ? downloadedTracks : tracks;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 14, backgroundColor: activeTheme.colors.bg.base }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Library</Text>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => setShowLinkImporter((prev) => !prev)}
            style={[styles.iconBtn, showLinkImporter && styles.linkActiveBtn]}
          >
            <Link2
              size={18}
              color={
                showLinkImporter
                  ? theme.colors.accent.default
                  : theme.colors.text.primary
              }
            />
          </Pressable>
          {onOpenJam && (
            <Pressable
              onPress={onOpenJam}
              style={[styles.iconBtn, jamRoom && styles.jamActiveBtn]}
            >
              <Radio
                size={18}
                color={jamRoom ? theme.colors.accent.success : theme.colors.text.primary}
              />
            </Pressable>
          )}
          <Pressable onPress={onOpenSettings} style={styles.iconBtn}>
            <Settings size={18} color={theme.colors.text.primary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.segmentRow}>
        <Pressable
          onPress={() => setTab("server")}
          style={[styles.segment, tab === "server" && styles.segmentActive]}
        >
          <Text style={[styles.segmentText, tab === "server" && styles.segmentTextActive]}>
            {isStandaloneYtm ? `Liked (${tracks.length})` : `Server (${tracks.length})`}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("downloaded")}
          style={[styles.segment, tab === "downloaded" && styles.segmentActive]}
        >
          <Text
            style={[
              styles.segmentText,
              tab === "downloaded" && styles.segmentTextActive,
            ]}
          >
            Offline ({downloadedTracks.length} • {formatBytes(totalBytes)})
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 175 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.text.primary}
          />
        }
      >
        {showLinkImporter && (
          <PlaylistLinkCard
            onPlaylistLoaded={(detail, autoDownload) => {
              setAutoDownloadPlaylist(autoDownload);
              setActivePlaylist(detail);
              setShowLinkImporter(false);
            }}
          />
        )}

        {activeList.length === 0 ? (
          <Text style={styles.emptyText}>
            {tab === "downloaded"
              ? "Download tracks or playlists for airplane-mode listening."
              : isStandaloneYtm
                ? "Sign in to YouTube Music or favorite tracks to see them here."
                : "No local tracks indexed on server yet."}
          </Text>
        ) : (
          activeList.map((track, idx) => (
            <TrackRow
              key={track.key}
              track={track}
              isActive={currentTrack?.key === track.key}
              onPress={() => audioPlayer.playQueue(activeList, idx)}
              onDownloadPress={() => offlineManager.downloadTrack(track)}
              onManagePress={() =>
                promptTrackManageActions(track, {
                  onRemovedFromServer: (removed) =>
                    setTracks((prev) => prev.filter((t) => t.key !== removed.key)),
                  onCoverUpdated: (updated) =>
                    setTracks((prev) =>
                      prev.map((t) => (t.key === updated.key ? updated : t))
                    ),
                })
              }
            />
          ))
        )}
      </ScrollView>

      <YTMPlaylistModal
        visible={Boolean(activePlaylist)}
        playlist={activePlaylist}
        loading={false}
        autoDownload={autoDownloadPlaylist}
        onClose={() => {
          setActivePlaylist(null);
          setAutoDownloadPlaylist(false);
        }}
        onPlaylistUpdated={setActivePlaylist}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    marginBottom: 14,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  headerActions: {
    flexDirection: "row",
    gap: 10,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  jamActiveBtn: {
    borderColor: theme.colors.accent.success,
    backgroundColor: "rgba(34, 197, 94, 0.14)",
  },
  linkActiveBtn: {
    borderColor: theme.colors.accent.default,
    backgroundColor: "rgba(139, 92, 246, 0.16)",
  },
  segmentRow: {
    flexDirection: "row",
    marginHorizontal: 18,
    marginBottom: 12,
    padding: 4,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
  },
  segment: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: theme.radius.sm,
    alignItems: "center",
  },
  segmentActive: {
    backgroundColor: theme.colors.glass.surfaceStrong,
  },
  segmentText: {
    color: theme.colors.text.muted,
    fontSize: 13,
    fontWeight: "600",
  },
  segmentTextActive: {
    color: theme.colors.text.primary,
  },
  emptyText: {
    color: theme.colors.text.muted,
    textAlign: "center",
    marginTop: 48,
    fontSize: 14,
  },
});
