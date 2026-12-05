import React, { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Radio, Settings } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi } from "../api/client";
import { TrackRow } from "../components/TrackRow";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { formatBytes, theme } from "../theme/tokens";
import type { UnifiedTrack } from "../types/music";

interface LibraryScreenProps {
  onOpenSettings: () => void;
  onOpenJam: () => void;
}

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  onOpenSettings,
  onOpenJam,
}) => {
  const insets = useSafeAreaInsets();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const downloads = useAppStore((s) => s.downloads);
  const jamRoom = useAppStore((s) => s.jamRoom);

  const [tab, setTab] = useState<"server" | "downloaded">(
    offlineOnlyMode ? "downloaded" : "server"
  );
  const [tracks, setTracks] = useState<UnifiedTrack[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadLibrary = useCallback(async () => {
    if (offlineOnlyMode) return;
    try {
      const res = await kuroApi.getLibraryTracks({ sort: "title", limit: 150 });
      setTracks(res);
    } catch {
      // Offline fallback
    }
  }, [offlineOnlyMode]);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadLibrary();
    setRefreshing(false);
  };

  const downloadedRecords = Object.values(downloads);
  const downloadedTracks = downloadedRecords.map((r) => r.track);
  const totalBytes = downloadedRecords.reduce((acc, r) => acc + r.bytes, 0);
  const activeList = tab === "downloaded" ? downloadedTracks : tracks;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 14 }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Library</Text>
        <View style={styles.headerActions}>
          <Pressable
            onPress={onOpenJam}
            style={[styles.iconBtn, jamRoom && styles.jamActiveBtn]}
          >
            <Radio
              size={18}
              color={jamRoom ? theme.colors.accent.success : theme.colors.text.primary}
            />
          </Pressable>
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
            Server ({tracks.length})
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
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.text.primary}
          />
        }
      >
        {activeList.length === 0 ? (
          <Text style={styles.emptyText}>
            {tab === "downloaded"
              ? "Download tracks or playlists for airplane-mode listening."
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
            />
          ))
        )}
      </ScrollView>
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
