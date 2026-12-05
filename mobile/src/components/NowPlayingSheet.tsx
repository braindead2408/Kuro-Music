import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import {
  CheckCircle2,
  ChevronDown,
  Download,
  HardDriveDownload,
  Heart,
  ListMusic,
  Mic2,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { State, usePlaybackState, useProgress } from "react-native-track-player";
import { fetchLyricsFromLRCLIB, kuroApi } from "../api/client";
import { audioPlayer } from "../services/audioPlayer";
import { jamClient } from "../services/jamClient";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { formatDuration, theme } from "../theme/tokens";
import type { LyricsPayload } from "../types/music";
import { AudioSpectrum } from "./AudioSpectrum";

const SCREEN_HEIGHT = Dimensions.get("window").height;

export const NowPlayingSheet: React.FC = () => {
  const insets = useSafeAreaInsets();
  const isOpen = useAppStore((s) => s.isNowPlayingOpen);
  const setOpen = useAppStore((s) => s.setNowPlayingOpen);
  const currentTrack = useAppStore((s) => s.currentTrack);
  const queue = useAppStore((s) => s.queue);
  const ambientPalette = useAppStore((s) => s.ambientPalette);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const jamRoom = useAppStore((s) => s.jamRoom);
  const isDownloaded = useAppStore((s) =>
    currentTrack ? Boolean(s.downloads[currentTrack.key]) : false
  );
  const downloadPct = useAppStore((s) =>
    currentTrack ? s.downloadProgress[currentTrack.key] : undefined
  );

  const playbackState = usePlaybackState();
  const progress = useProgress(250);
  const isPlaying = playbackState.state === State.Playing;

  const [panelMode, setPanelMode] = useState<"art" | "lyrics" | "queue">("art");
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [savingToServer, setSavingToServer] = useState(false);
  const [savedToServerDone, setSavedToServerDone] = useState(false);

  // Sheet swipe-down dismissal animation (60fps UI thread)
  const translateY = useSharedValue(0);

  // Scrubber shared values
  const scrubberWidth = useSharedValue(1);
  const isScrubbing = useSharedValue(false);
  const scrubRatio = useSharedValue(0);
  const [previewTime, setPreviewTime] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      translateY.value = withSpring(0, { damping: 24, stiffness: 220 });
    }
  }, [isOpen, translateY]);

  useEffect(() => {
    setSavedToServerDone(Boolean(currentTrack?.savedTrackId));
    setLyrics(null);
    if (!currentTrack) return;
    setLyricsLoading(true);
    fetchLyricsFromLRCLIB(currentTrack)
      .then(setLyrics)
      .finally(() => setLyricsLoading(false));
  }, [currentTrack?.key]);

  const activeLyricIndex = useMemo(() => {
    if (!lyrics?.synced.length) return -1;
    const posMs = progress.position * 1000;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if ((lyrics.synced[i]?.timeMs ?? 0) <= posMs) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, progress.position]);

  const sheetDismissGesture = Gesture.Pan()
    .activeOffsetY([10, 999])
    .onUpdate((e) => {
      if (e.translationY > 0) {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (e.translationY > 140 || e.velocityY > 900) {
        translateY.value = withTiming(SCREEN_HEIGHT, { duration: 220 }, () => {
          runOnJS(setOpen)(false);
        });
      } else {
        translateY.value = withSpring(0, { damping: 22, stiffness: 240 });
      }
    });

  const commitSeek = (ratio: number) => {
    const dur = progress.duration || currentTrack?.duration || 0;
    if (dur > 0) {
      audioPlayer.seekTo(ratio * dur);
    }
    setPreviewTime(null);
  };

  const updatePreview = (ratio: number) => {
    const dur = progress.duration || currentTrack?.duration || 0;
    setPreviewTime(ratio * dur);
  };

  const scrubGesture = Gesture.Pan()
    .onBegin((e) => {
      isScrubbing.value = true;
      const ratio = Math.min(1, Math.max(0, e.x / Math.max(1, scrubberWidth.value)));
      scrubRatio.value = ratio;
      runOnJS(updatePreview)(ratio);
    })
    .onUpdate((e) => {
      const ratio = Math.min(1, Math.max(0, e.x / Math.max(1, scrubberWidth.value)));
      scrubRatio.value = ratio;
      runOnJS(updatePreview)(ratio);
    })
    .onEnd(() => {
      isScrubbing.value = false;
      runOnJS(commitSeek)(scrubRatio.value);
    });

  const animatedSheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const currentDuration = progress.duration || currentTrack?.duration || 0;
  const displayedPosition = previewTime !== null ? previewTime : progress.position;
  const progressFraction =
    currentDuration > 0 ? Math.min(1, Math.max(0, displayedPosition / currentDuration)) : 0;

  const animatedFillStyle = useAnimatedStyle(() => ({
    width: `${(isScrubbing.value ? scrubRatio.value : progressFraction) * 100}%`,
  }));

  const handleSaveToServer = async () => {
    if (!currentTrack?.ytmVideoId || savingToServer) return;
    setSavingToServer(true);
    try {
      const job = await kuroApi.saveYTMTrackToServer(currentTrack.ytmVideoId);
      if (job.status === "completed") {
        setSavedToServerDone(true);
        return;
      }
      // Poll job status briefly
      const poll = setInterval(async () => {
        try {
          const latest = await kuroApi.getYTMJob(job.id);
          if (latest.status === "completed") {
            clearInterval(poll);
            setSavingToServer(false);
            setSavedToServerDone(true);
          } else if (latest.status === "failed") {
            clearInterval(poll);
            setSavingToServer(false);
            Alert.alert("Save Failed", latest.error ?? "Server download failed");
          }
        } catch {
          clearInterval(poll);
          setSavingToServer(false);
        }
      }, 2000);
    } catch {
      setSavingToServer(false);
      Alert.alert("Save Failed", "Could not queue download on server");
    }
  };

  if (!currentTrack) return null;

  return (
    <Modal
      visible={isOpen}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={() => setOpen(false)}
    >
      <GestureDetector gesture={sheetDismissGesture}>
        <Animated.View style={[styles.root, animatedSheetStyle]}>
          <LinearGradient
            colors={[
              `${ambientPalette.primary}55`,
              `${ambientPalette.secondary}CC`,
              theme.colors.bg.base,
            ]}
            locations={[0, 0.42, 0.92]}
            style={StyleSheet.absoluteFill}
          />

          <View style={[styles.safeBody, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20 }]}>
            {/* Drag Handle + Header */}
            <View style={styles.grabber} />
            <View style={styles.header}>
              <Pressable onPress={() => setOpen(false)} hitSlop={12}>
                <ChevronDown size={26} color={theme.colors.text.primary} />
              </Pressable>

              <View style={styles.qualityPill}>
                <Text style={styles.qualityText}>
                  {isDownloaded ? `${currentTrack.qualityLabel} • OFFLINE` : currentTrack.qualityLabel}
                </Text>
              </View>

              <View style={styles.headerRight}>
                <Pressable
                  onPress={() => setPanelMode((m) => (m === "lyrics" ? "art" : "lyrics"))}
                  hitSlop={10}
                  style={[styles.iconPill, panelMode === "lyrics" && styles.iconPillActive]}
                >
                  <Mic2 size={18} color={theme.colors.text.primary} />
                </Pressable>
                <Pressable
                  onPress={() => setPanelMode((m) => (m === "queue" ? "art" : "queue"))}
                  hitSlop={10}
                  style={[styles.iconPill, panelMode === "queue" && styles.iconPillActive]}
                >
                  <ListMusic size={18} color={theme.colors.text.primary} />
                </Pressable>
              </View>
            </View>

            {/* Main Viewport: Artwork / Synced Lyrics / Queue Drawer */}
            <View style={styles.centerStage}>
              {panelMode === "art" && (
                <View style={styles.artworkCard}>
                  {currentTrack.coverUrl ? (
                    <Image
                      source={{ uri: currentTrack.coverUrl }}
                      style={styles.artwork}
                      contentFit="cover"
                      transition={250}
                    />
                  ) : (
                    <View style={[styles.artwork, styles.artworkPlaceholder]}>
                      <Music2 size={64} color={theme.colors.text.muted} />
                    </View>
                  )}
                </View>
              )}

              {panelMode === "lyrics" && (
                <ScrollView
                  style={styles.lyricsBox}
                  contentContainerStyle={styles.lyricsContent}
                  showsVerticalScrollIndicator={false}
                >
                  {lyricsLoading ? (
                    <ActivityIndicator color={theme.colors.text.primary} style={{ marginTop: 40 }} />
                  ) : lyrics?.synced.length ? (
                    lyrics.synced.map((line, idx) => {
                      const active = idx === activeLyricIndex;
                      return (
                        <Pressable
                          key={`${line.timeMs}-${idx}`}
                          onPress={() => audioPlayer.seekTo(line.timeMs / 1000)}
                        >
                          <Text
                            style={[
                              styles.lyricLine,
                              active && styles.lyricLineActive,
                            ]}
                          >
                            {line.text}
                          </Text>
                        </Pressable>
                      );
                    })
                  ) : lyrics?.plain ? (
                    <Text style={styles.lyricPlain}>{lyrics.plain}</Text>
                  ) : (
                    <Text style={styles.emptyPanelText}>
                      No synced or plain lyrics found on LRCLIB for this track.
                    </Text>
                  )}
                </ScrollView>
              )}

              {panelMode === "queue" && (
                <ScrollView style={styles.queueBox} showsVerticalScrollIndicator={false}>
                  <Text style={styles.queueTitle}>Up Next ({queue.length})</Text>
                  {queue.map((item, idx) => {
                    const isCurr = item.key === currentTrack.key;
                    return (
                      <Pressable
                        key={`${item.key}-${idx}`}
                        onPress={() => audioPlayer.skipToQueueIndex(idx)}
                        style={[styles.queueRow, isCurr && styles.queueRowActive]}
                      >
                        <Text style={styles.queueIdx}>{idx + 1}</Text>
                        <View style={{ flex: 1 }}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.queueItemTitle,
                              isCurr && { color: ambientPalette.primary },
                            ]}
                          >
                            {item.title}
                          </Text>
                          <Text numberOfLines={1} style={styles.queueItemArtist}>
                            {item.artist}
                          </Text>
                        </View>
                        <Text style={styles.queueDur}>{formatDuration(item.duration)}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            {/* Track Meta & Favorite */}
            <View style={styles.metaRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text numberOfLines={1} style={styles.trackTitle}>
                  {currentTrack.title}
                </Text>
                <Text numberOfLines={1} style={styles.trackArtist}>
                  {currentTrack.artist} • {currentTrack.album}
                </Text>
              </View>
              <Pressable
                onPress={async () => {
                  const nextFav = !favorited;
                  setFavorited(nextFav);
                  try {
                    const res = await kuroApi.toggleFavorite(currentTrack);
                    setFavorited(res.favorited);
                    // Two-way like sync to Google / YouTube Music
                    if (ytmConnected && currentTrack.ytmVideoId) {
                      kuroApi
                        .rateYtmSong(
                          currentTrack.ytmVideoId,
                          res.favorited ? "LIKE" : "INDIFFERENT"
                        )
                        .catch(() => {});
                    }
                  } catch {
                    setFavorited((v) => !v);
                  }
                }}
                hitSlop={10}
              >
                <Heart
                  size={24}
                  color={favorited ? theme.colors.accent.danger : theme.colors.text.secondary}
                  fill={favorited ? theme.colors.accent.danger : "transparent"}
                />
              </Pressable>
            </View>

            {/* Real-Time Audio Spectrum Visualizer */}
            <AudioSpectrum
              isPlaying={isPlaying}
              accentColor={ambientPalette.primary}
            />

            {/* 60fps Interactive Scrubber */}
            <View style={styles.scrubberWrap}>
              <GestureDetector gesture={scrubGesture}>
                <View
                  style={styles.scrubHitArea}
                  onLayout={(e) => {
                    scrubberWidth.value = e.nativeEvent.layout.width;
                  }}
                >
                  <View style={styles.scrubTrack}>
                    <Animated.View
                      style={[
                        styles.scrubFill,
                        animatedFillStyle,
                        { backgroundColor: theme.colors.text.primary },
                      ]}
                    />
                  </View>
                </View>
              </GestureDetector>
              <View style={styles.timeRow}>
                <Text style={styles.timeText}>{formatDuration(displayedPosition)}</Text>
                <Text style={styles.timeText}>{formatDuration(currentDuration)}</Text>
              </View>
            </View>

            {/* Transport Controls */}
            <View style={styles.transport}>
              <Pressable
                onPress={() => {
                  audioPlayer.previous();
                  if (jamRoom) jamClient.previous();
                }}
                hitSlop={12}
              >
                <SkipBack size={30} color={theme.colors.text.primary} fill={theme.colors.text.primary} />
              </Pressable>

              <Pressable
                onPress={() => {
                  audioPlayer.togglePlayPause(isPlaying);
                  if (jamRoom) jamClient.togglePlay(isPlaying);
                }}
                style={styles.playButton}
              >
                {isPlaying ? (
                  <Pause size={30} color={theme.colors.bg.base} fill={theme.colors.bg.base} />
                ) : (
                  <Play size={30} color={theme.colors.bg.base} fill={theme.colors.bg.base} style={{ marginLeft: 3 }} />
                )}
              </Pressable>

              <Pressable
                onPress={() => {
                  audioPlayer.next();
                  if (jamRoom) jamClient.next();
                }}
                hitSlop={12}
              >
                <SkipForward size={30} color={theme.colors.text.primary} fill={theme.colors.text.primary} />
              </Pressable>
            </View>

            {/* Bottom Utility Bar: Offline Phone Download + Save to Server (for YTM) */}
            <View style={styles.bottomActions}>
              <Pressable
                onPress={() => {
                  if (isDownloaded) {
                    offlineManager.removeDownload(currentTrack.key);
                  } else {
                    offlineManager.downloadTrack(currentTrack);
                  }
                }}
                style={styles.utilityBtn}
              >
                {downloadPct !== undefined ? (
                  <ActivityIndicator size="small" color={theme.colors.text.primary} />
                ) : isDownloaded ? (
                  <CheckCircle2 size={16} color={theme.colors.accent.success} />
                ) : (
                  <Download size={16} color={theme.colors.text.secondary} />
                )}
                <Text style={styles.utilityText}>
                  {isDownloaded ? "Offline Ready" : "Download"}
                </Text>
              </Pressable>

              {currentTrack.sourceType === "ytm" && currentTrack.ytmVideoId && (
                <Pressable
                  onPress={handleSaveToServer}
                  disabled={savingToServer || savedToServerDone}
                  style={[
                    styles.utilityBtn,
                    savedToServerDone && { borderColor: `${theme.colors.accent.success}55` },
                  ]}
                >
                  {savingToServer ? (
                    <ActivityIndicator size="small" color={theme.colors.accent.default} />
                  ) : (
                    <HardDriveDownload
                      size={16}
                      color={
                        savedToServerDone
                          ? theme.colors.accent.success
                          : theme.colors.accent.default
                      }
                    />
                  )}
                  <Text style={styles.utilityText}>
                    {savedToServerDone
                      ? "Saved to Server"
                      : savingToServer
                      ? "Saving..."
                      : "Save to Server"}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </Animated.View>
      </GestureDetector>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  safeBody: {
    flex: 1,
    paddingHorizontal: 22,
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
    marginBottom: 10,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  qualityPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  qualityText: {
    color: theme.colors.text.primary,
    ...theme.typography.micro,
  },
  headerRight: {
    flexDirection: "row",
    gap: 8,
  },
  iconPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.glass.surface,
  },
  iconPillActive: {
    backgroundColor: theme.colors.glass.surfaceStrong,
  },
  centerStage: {
    flex: 1,
    justifyContent: "center",
    marginVertical: 18,
  },
  artworkCard: {
    alignSelf: "center",
    width: "100%",
    aspectRatio: 1,
    maxWidth: 340,
    borderRadius: theme.radius.xl,
    overflow: "hidden",
    backgroundColor: theme.colors.bg.elevated,
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 14 },
  },
  artwork: {
    width: "100%",
    height: "100%",
  },
  artworkPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  lyricsBox: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.28)",
    borderRadius: theme.radius.lg,
    paddingHorizontal: 18,
  },
  lyricsContent: {
    paddingVertical: 24,
    gap: 16,
  },
  lyricLine: {
    color: "rgba(255,255,255,0.42)",
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 28,
  },
  lyricLineActive: {
    color: theme.colors.text.primary,
    fontSize: 22,
  },
  lyricPlain: {
    color: theme.colors.text.secondary,
    fontSize: 16,
    lineHeight: 24,
  },
  emptyPanelText: {
    color: theme.colors.text.muted,
    textAlign: "center",
    marginTop: 48,
    fontSize: 14,
  },
  queueBox: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.32)",
    borderRadius: theme.radius.lg,
    padding: 14,
  },
  queueTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h3,
    marginBottom: 12,
  },
  queueRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: theme.radius.sm,
    gap: 10,
  },
  queueRowActive: {
    backgroundColor: theme.colors.glass.surface,
  },
  queueIdx: {
    color: theme.colors.text.muted,
    width: 22,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  queueItemTitle: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "600",
  },
  queueItemArtist: {
    color: theme.colors.text.secondary,
    fontSize: 12,
  },
  queueDur: {
    color: theme.colors.text.muted,
    fontSize: 12,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
  },
  trackTitle: {
    color: theme.colors.text.primary,
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  trackArtist: {
    color: theme.colors.text.secondary,
    fontSize: 14,
    marginTop: 3,
  },
  scrubberWrap: {
    marginBottom: 14,
  },
  scrubHitArea: {
    paddingVertical: 10,
  },
  scrubTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.18)",
    overflow: "hidden",
  },
  scrubFill: {
    height: 4,
    borderRadius: 2,
  },
  timeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  timeText: {
    color: theme.colors.text.muted,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  transport: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    marginBottom: 18,
  },
  playButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: theme.colors.text.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  bottomActions: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 12,
  },
  utilityBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  utilityText: {
    color: theme.colors.text.primary,
    fontSize: 12,
    fontWeight: "600",
  },
});
