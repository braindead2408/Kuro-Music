import React from "react";
import { Alert, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import {
  CheckCircle2,
  Download,
  ImagePlus,
  ListEnd,
  ListPlus,
  ListStart,
  Music2,
  Trash2,
  X,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";

export const TrackActionsModal: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const sheet = useAppStore((s) => s.trackActionSheet);
  const setTrackActionSheet = useAppStore((s) => s.setTrackActionSheet);
  const setPlaylistPickerTrack = useAppStore((s) => s.setPlaylistPickerTrack);
  const downloads = useAppStore((s) => s.downloads);

  if (!sheet) return null;

  const { track, opts } = sheet;
  const isDownloaded = Boolean(downloads[track.key]);
  const hasServerTrack = !isStandaloneYtm && Boolean(track.trackId);
  const close = () => setTrackActionSheet(null);

  const runAndClose = (fn: () => unknown) => {
    close();
    Promise.resolve(fn()).catch(() => {});
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            {
              backgroundColor: activeTheme.colors.bg.elevated,
              borderColor: activeTheme.colors.glass.border,
              paddingBottom: Math.max(insets.bottom + 16, 22),
            },
          ]}
        >
          <View style={styles.header}>
            {track.coverThumbUrl || track.coverUrl ? (
              <Image
                source={{ uri: track.coverThumbUrl ?? track.coverUrl ?? undefined }}
                style={styles.cover}
                contentFit="cover"
              />
            ) : (
              <View style={[styles.cover, styles.coverFallback]}>
                <Music2 size={18} color={theme.colors.text.muted} />
              </View>
            )}
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text numberOfLines={1} style={styles.title}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={styles.artist}>
                {track.artist}
              </Text>
            </View>
            <Pressable onPress={close} hitSlop={10}>
              <X size={20} color={theme.colors.text.secondary} />
            </Pressable>
          </View>

          <Pressable
            onPress={() => runAndClose(() => audioPlayer.playNext(track))}
            style={styles.actionRow}
          >
            <ListStart size={19} color={activeTheme.colors.accent.default} />
            <Text style={styles.actionText}>Play Next</Text>
          </Pressable>

          <Pressable
            onPress={() => runAndClose(() => audioPlayer.addToQueue(track))}
            style={styles.actionRow}
          >
            <ListEnd size={19} color={activeTheme.colors.text.primary} />
            <Text style={styles.actionText}>Add to Queue</Text>
          </Pressable>

          <Pressable
            onPress={() =>
              runAndClose(() => {
                setPlaylistPickerTrack(track);
              })
            }
            style={styles.actionRow}
          >
            <ListPlus size={19} color={activeTheme.colors.text.primary} />
            <Text style={styles.actionText}>Add to Playlist</Text>
          </Pressable>

          {!isDownloaded ? (
            <Pressable
              onPress={() =>
                runAndClose(() => {
                  useAppStore.getState().showToast(`Downloading: ${track.title}`);
                  offlineManager
                    .downloadTrack(track)
                    .then(() => {
                      useAppStore.getState().showToast(`Saved Offline: ${track.title}`);
                    })
                    .catch(() => {
                      Alert.alert("Download Failed", "Could not save track offline.");
                    });
                })
              }
              style={styles.actionRow}
            >
              <Download size={19} color={theme.colors.accent.success} />
              <Text style={styles.actionText}>Download Offline</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() =>
                runAndClose(async () => {
                  await offlineManager.removeDownload(track.key);
                  useAppStore.getState().showToast("Removed from device");
                  opts?.onRemovedFromDevice?.(track);
                })
              }
              style={styles.actionRow}
            >
              <CheckCircle2 size={19} color={theme.colors.accent.danger} />
              <Text style={[styles.actionText, { color: theme.colors.accent.danger }]}>
                Remove from Device
              </Text>
            </Pressable>
          )}

          {hasServerTrack && track.trackId && (
            <>
              <Pressable
                onPress={() =>
                  runAndClose(async () => {
                    try {
                      const updated = await kuroApi.refreshTrackHdCover(track.trackId!);
                      const curr = useAppStore.getState().currentTrack;
                      if (curr?.key === updated.key) {
                        useAppStore.getState().setCurrentTrack(updated);
                      }
                      opts?.onCoverUpdated?.(updated);
                      Alert.alert("Cover Updated", "Fetched HD album artwork.");
                    } catch {
                      Alert.alert("Cover Update Failed", "Could not fetch HD cover art.");
                    }
                  })
                }
                style={styles.actionRow}
              >
                <ImagePlus size={19} color={activeTheme.colors.text.primary} />
                <Text style={styles.actionText}>Fetch HD Cover</Text>
              </Pressable>

              <Pressable
                onPress={() =>
                  runAndClose(async () => {
                    try {
                      await kuroApi.removeTrackFromServer(track.trackId!);
                      opts?.onRemovedFromServer?.(track);
                    } catch {
                      Alert.alert("Remove Failed", "Could not remove track from server.");
                    }
                  })
                }
                style={styles.actionRow}
              >
                <Trash2 size={19} color={theme.colors.accent.danger} />
                <Text style={[styles.actionText, { color: theme.colors.accent.danger }]}>
                  Remove from Server
                </Text>
              </Pressable>

              {isDownloaded && (
                <Pressable
                  onPress={() =>
                    runAndClose(async () => {
                      try {
                        await offlineManager.removeDownload(track.key);
                        await kuroApi.removeTrackFromServer(track.trackId!);
                        opts?.onRemovedFromDevice?.(track);
                        opts?.onRemovedFromServer?.(track);
                      } catch {
                        Alert.alert("Remove Failed", "Could not remove track from server.");
                      }
                    })
                  }
                  style={styles.actionRow}
                >
                  <Trash2 size={19} color={theme.colors.accent.danger} />
                  <Text style={[styles.actionText, { color: theme.colors.accent.danger }]}>
                    Remove from Server &amp; Device
                  </Text>
                </Pressable>
              )}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.65)",
  },
  sheet: {
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 14,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.glass.borderSubtle,
  },
  cover: {
    width: 44,
    height: 44,
    borderRadius: 10,
    marginRight: 12,
    backgroundColor: theme.colors.bg.base,
  },
  coverFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
  },
  artist: {
    color: theme.colors.text.secondary,
    fontSize: 12.5,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 13,
  },
  actionText: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "600",
  },
});
