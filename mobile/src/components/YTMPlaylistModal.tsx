import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import {
  CheckCircle2,
  Download,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi, mapYTMTrackToUnified } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";
import type { UnifiedTrack, YTMPlaylistDetailDTO } from "../types/music";
import { TrackRow } from "./TrackRow";

interface YTMPlaylistModalProps {
  visible: boolean;
  playlist: YTMPlaylistDetailDTO | null;
  loading: boolean;
  autoDownload?: boolean;
  onClose: () => void;
  onPlaylistUpdated?: (next: YTMPlaylistDetailDTO) => void;
}

export const YTMPlaylistModal: React.FC<YTMPlaylistModalProps> = ({
  visible,
  playlist,
  loading,
  autoDownload = false,
  onClose,
  onPlaylistUpdated,
}) => {
  const insets = useSafeAreaInsets();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const downloads = useAppStore((s) => s.downloads);

  const [mirrorSaving, setMirrorSaving] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [batchStatus, setBatchStatus] = useState<{
    processed: number;
    total: number;
    completed: number;
    currentTitle: string;
  } | null>(null);

  const autoTriggeredForId = useRef<string | null>(null);

  const queue: UnifiedTrack[] = useMemo(
    () => (playlist?.tracks ?? []).map(mapYTMTrackToUnified),
    [playlist]
  );

  const downloadedCount = useMemo(
    () => queue.filter((t) => Boolean(downloads[t.key])).length,
    [queue, downloads]
  );

  const allDownloaded =
    queue.length > 0 &&
    downloadedCount === queue.length &&
    Boolean(playlist?.auto_mirror);

  const handleDownloadAll = async (targetQueue: UnifiedTrack[] = queue) => {
    if (downloadingAll || targetQueue.length === 0) return;
    setDownloadingAll(true);
    setBatchStatus({
      processed: 0,
      total: targetQueue.length,
      completed: 0,
      currentTitle: targetQueue[0]?.title ?? "",
    });
    try {
      const serverPromise =
        !isStandaloneYtm && playlist
          ? kuroApi
              .toggleYtmPlaylistMirror(playlist.playlist_id, true, playlist.title)
              .then((res) => {
                onPlaylistUpdated?.({ ...playlist, auto_mirror: res.auto_mirror });
                return res.queued_tracks;
              })
              .catch(() => null)
          : Promise.resolve(null);

      const phonePromise = offlineManager.downloadPlaylist(
        targetQueue,
        (processed, total, completed, track) => {
          setBatchStatus({
            processed,
            total,
            completed,
            currentTitle: track.title,
          });
        }
      );

      const [serverQueued, phoneCount] = await Promise.all([
        serverPromise,
        phonePromise,
      ]);

      const serverNote = isStandaloneYtm
        ? ""
        : serverQueued !== null
          ? `\nServer: ${serverQueued} new tracks queued for download.`
          : "\nServer sync could not be confirmed.";
      Alert.alert(
        "Playlist Download Complete",
        `Phone: ${phoneCount} of ${targetQueue.length} tracks saved offline.${serverNote}`
      );
    } catch {
      Alert.alert("Download Error", "Could not finish downloading this playlist.");
    } finally {
      setDownloadingAll(false);
      setBatchStatus(null);
    }
  };

  useEffect(() => {
    if (!visible) {
      autoTriggeredForId.current = null;
      return;
    }
    if (
      autoDownload &&
      playlist &&
      !loading &&
      queue.length > 0 &&
      autoTriggeredForId.current !== playlist.playlist_id
    ) {
      autoTriggeredForId.current = playlist.playlist_id;
      handleDownloadAll(queue);
    }
  }, [visible, autoDownload, playlist, loading, queue]);

  const handleToggleMirror = async (enabled: boolean) => {
    if (!playlist || mirrorSaving) return;
    setMirrorSaving(true);
    try {
      const res = await kuroApi.toggleYtmPlaylistMirror(
        playlist.playlist_id,
        enabled,
        playlist.title
      );
      onPlaylistUpdated?.({ ...playlist, auto_mirror: res.auto_mirror });
      if (enabled) {
        Alert.alert(
          "Auto-Mirror Enabled",
          `Syncing ${res.queued_tracks} new tracks with cover art & lyrics to your server.`
        );
      }
    } catch {
      Alert.alert("Mirror Failed", "Could not update playlist mirror setting.");
    } finally {
      setMirrorSaving(false);
    }
  };

  const progressRatio =
    batchStatus && batchStatus.total > 0
      ? batchStatus.processed / batchStatus.total
      : 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom + 18, 24) }]}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text numberOfLines={1} style={styles.modalTitle}>
                {playlist?.title ?? "Loading Playlist..."}
              </Text>
              {playlist && !loading && (
                <Text style={styles.modalSubtitle}>
                  {queue.length} tracks • {downloadedCount} offline
                </Text>
              )}
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={22} color={theme.colors.text.primary} />
            </Pressable>
          </View>

          {loading || !playlist ? (
            <ActivityIndicator
              color={theme.colors.accent.default}
              style={{ marginVertical: 40 }}
            />
          ) : (
            <>
              {/* Play All + Download All Offline actions */}
              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => {
                    if (queue.length > 0) {
                      audioPlayer.playQueue(queue, 0);
                    }
                  }}
                  disabled={queue.length === 0}
                  style={[styles.primaryBtn, queue.length === 0 && styles.disabledBtn]}
                >
                  <Play
                    size={14}
                    color={theme.colors.bg.base}
                    fill={theme.colors.bg.base}
                  />
                  <Text style={styles.primaryBtnText}>Play All</Text>
                </Pressable>

                <Pressable
                  onPress={() => handleDownloadAll(queue)}
                  disabled={downloadingAll || queue.length === 0 || allDownloaded}
                  style={[
                    styles.downloadBtn,
                    allDownloaded && styles.downloadDoneBtn,
                    (downloadingAll || queue.length === 0) && styles.disabledBtn,
                  ]}
                >
                  {downloadingAll ? (
                    <ActivityIndicator size="small" color={theme.colors.text.primary} />
                  ) : allDownloaded ? (
                    <CheckCircle2 size={15} color={theme.colors.accent.success} />
                  ) : (
                    <Download size={15} color={theme.colors.text.primary} />
                  )}
                  <Text
                    style={[
                      styles.downloadBtnText,
                      allDownloaded && { color: theme.colors.accent.success },
                    ]}
                  >
                    {downloadingAll && batchStatus
                      ? `${batchStatus.processed}/${batchStatus.total}`
                      : allDownloaded
                        ? "All Offline"
                        : "Download All"}
                  </Text>
                </Pressable>
              </View>

              {batchStatus && (
                <View style={styles.progressBox}>
                  <View style={styles.progressHeader}>
                    <Text numberOfLines={1} style={styles.progressText}>
                      Downloading: {batchStatus.currentTitle}
                    </Text>
                    <Text style={styles.progressCount}>
                      {batchStatus.processed}/{batchStatus.total}
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${Math.round(progressRatio * 100)}%` },
                      ]}
                    />
                  </View>
                </View>
              )}

              {!isStandaloneYtm && (
                <View style={styles.mirrorCard}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <RefreshCw size={15} color={theme.colors.accent.default} />
                      <Text style={styles.mirrorTitle}>Auto-Mirror to Server</Text>
                    </View>
                    <Text style={styles.mirrorSub}>
                      Save all tracks, cover art &amp; synced lyrics to your server via yt-dlp
                    </Text>
                  </View>
                  <Switch
                    value={playlist.auto_mirror}
                    onValueChange={handleToggleMirror}
                    disabled={mirrorSaving}
                    trackColor={{ false: "#27272A", true: theme.colors.accent.default }}
                    thumbColor="#FAFAFA"
                  />
                </View>
              )}

              <ScrollView style={{ maxHeight: 380 }} nestedScrollEnabled>
                {queue.length === 0 ? (
                  <Text style={styles.emptyText}>No tracks found in this playlist.</Text>
                ) : (
                  queue.map((unified, idx) => (
                    <View
                      key={`${unified.key}-${idx}`}
                      style={{ flexDirection: "row", alignItems: "center" }}
                    >
                      <View style={{ flex: 1 }}>
                        <TrackRow
                          track={unified}
                          isActive={currentTrack?.key === unified.key}
                          onPress={() => audioPlayer.playQueue(queue, idx)}
                          onDownloadPress={() => offlineManager.downloadTrack(unified)}
                        />
                      </View>
                      {!isStandaloneYtm && ytmConnected && unified.ytmVideoId && (
                        <Pressable
                          onPress={async () => {
                            try {
                              await kuroApi.removeYtmPlaylistItems(
                                playlist.playlist_id,
                                [unified.ytmVideoId!]
                              );
                              onPlaylistUpdated?.({
                                ...playlist,
                                tracks: playlist.tracks.filter((_, i) => i !== idx),
                              });
                            } catch {
                              Alert.alert(
                                "Error",
                                "Could not remove track from YT Music playlist."
                              );
                            }
                          }}
                          hitSlop={8}
                          style={{ paddingHorizontal: 6 }}
                        >
                          <Trash2 size={15} color={theme.colors.text.muted} />
                        </Pressable>
                      )}
                    </View>
                  ))
                )}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: theme.colors.bg.elevated,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: 18,
    borderTopWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  modalTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
  },
  modalSubtitle: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 12,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: theme.colors.text.primary,
    paddingVertical: 11,
    borderRadius: theme.radius.md,
  },
  primaryBtnText: {
    color: theme.colors.bg.base,
    fontSize: 13,
    fontWeight: "700",
  },
  downloadBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: theme.colors.accent.default,
    paddingVertical: 11,
    borderRadius: theme.radius.md,
  },
  downloadDoneBtn: {
    backgroundColor: "rgba(34, 197, 94, 0.16)",
    borderWidth: 1,
    borderColor: "rgba(34, 197, 94, 0.4)",
  },
  downloadBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  disabledBtn: {
    opacity: 0.65,
  },
  progressBox: {
    marginBottom: 12,
    padding: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.base,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  progressText: {
    flex: 1,
    color: theme.colors.text.secondary,
    fontSize: 12,
  },
  progressCount: {
    color: theme.colors.text.primary,
    fontSize: 12,
    fontWeight: "700",
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.glass.surfaceStrong,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: theme.colors.accent.default,
  },
  mirrorCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.base,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    marginBottom: 12,
  },
  mirrorTitle: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "700",
  },
  mirrorSub: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    marginTop: 3,
  },
  emptyText: {
    color: theme.colors.text.muted,
    textAlign: "center",
    paddingVertical: 24,
    fontSize: 13,
  },
});
