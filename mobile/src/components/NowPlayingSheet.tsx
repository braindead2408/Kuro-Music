import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Dimensions,
  Modal,
  Pressable,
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
  Moon,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
} from "lucide-react-native";
import { Gesture, GestureDetector, ScrollView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import TrackPlayer, { RepeatMode, State, usePlaybackState, useProgress } from "react-native-track-player";
import { fetchLyricsFromLRCLIB, kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { audioPlayer } from "../services/audioPlayer";
import { jamClient } from "../services/jamClient";
import { offlineManager } from "../services/offlineManager";
import { promptTrackManageActions } from "../services/trackActions";
import { useAppStore } from "../store/useAppStore";
import { formatDuration, theme, useTheme } from "../theme/tokens";
import type { LyricsPayload } from "../types/music";
import { ShareCardModal } from "./ShareCardModal";

const SCREEN_HEIGHT = Dimensions.get("window").height;

export const NowPlayingSheet: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const isOpen = useAppStore((s) => s.isNowPlayingOpen);
  const setOpen = useAppStore((s) => s.setNowPlayingOpen);
  const currentTrack = useAppStore((s) => s.currentTrack);
  const queue = useAppStore((s) => s.queue);
  const ambientPalette = useAppStore((s) => s.ambientPalette);
  const dynamicAlbumGlow = useAppStore((s) => s.dynamicAlbumGlow);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const jamRoom = useAppStore((s) => s.jamRoom);
  const sleepTimerEndsAt = useAppStore((s) => s.sleepTimerEndsAt);
  const loadingTrackKey = useAppStore((s) => s.loadingTrackKey);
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
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(RepeatMode.Off);
  const [shareOpen, setShareOpen] = useState(false);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);

  const translateY = useSharedValue(0);
  const scrubberWidth = useSharedValue(1);
  const isScrubbing = useSharedValue(false);
  const scrubRatio = useSharedValue(0);
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  const seekHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    translateY.value = 0;
    audioPlayer.getRepeatMode().then(setRepeatMode);
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [isOpen, translateY, setOpen]);

  useEffect(() => {
    setSavedToServerDone(Boolean(currentTrack?.savedTrackId));
    setFavorited(
      isStandaloneYtm && currentTrack
        ? Boolean(useAppStore.getState().localFavorites[currentTrack.key])
        : false
    );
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
    .activeOffsetY([24, 999])
    .onUpdate((e) => {
      if (e.translationY > 0) {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (e.translationY > 140 || e.velocityY > 900) {
        translateY.value = withTiming(SCREEN_HEIGHT, { duration: 180 }, () => {
          runOnJS(setOpen)(false);
        });
      } else {
        translateY.value = withSpring(0, { damping: 22, stiffness: 260 });
      }
    });

  const commitSeek = async (ratio: number) => {
    const clamped = Math.min(1, Math.max(0, ratio));
    let dur = progress.duration || currentTrack?.duration || 0;
    if (dur <= 0) {
      const liveProg = await TrackPlayer.getProgress().catch(() => null);
      dur = liveProg?.duration || 0;
    }
    if (dur > 0) {
      const targetSec = clamped * dur;
      setPreviewTime(targetSec);
      if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
      seekHoldTimerRef.current = setTimeout(() => {
        setPreviewTime(null);
      }, 450);
      await audioPlayer.seekTo(targetSec).catch(() => {});
    } else {
      setPreviewTime(null);
    }
  };

  const updatePreview = (ratio: number) => {
    const dur = progress.duration || currentTrack?.duration || 0;
    if (dur > 0) {
      setPreviewTime(ratio * dur);
    }
  };

  const scrubPan = Gesture.Pan()
    .minDistance(4)
    .activeOffsetX([-4, 4])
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
    .onFinalize((e, success) => {
      isScrubbing.value = false;
      if (success) {
        const ratio = Math.min(1, Math.max(0, e.x / Math.max(1, scrubberWidth.value)));
        scrubRatio.value = ratio;
        runOnJS(commitSeek)(ratio);
      }
    });

  const scrubTap = Gesture.Tap()
    .maxDistance(12)
    .onEnd((e, success) => {
      if (!success) return;
      const ratio = Math.min(1, Math.max(0, e.x / Math.max(1, scrubberWidth.value)));
      scrubRatio.value = ratio;
      runOnJS(commitSeek)(ratio);
    });

  const scrubGesture = Gesture.Race(scrubPan, scrubTap);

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
        setSavingToServer(false);
        return;
      }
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

  if (!isOpen || !currentTrack) return null;

  const isTrackLoading = loadingTrackKey === currentTrack.key;
  const glowPrimary = dynamicAlbumGlow
    ? ambientPalette.primary
    : activeTheme.colors.accent.default;
  const glowSecondary = dynamicAlbumGlow
    ? ambientPalette.secondary
    : activeTheme.colors.accent.glowSecondary;

  const openSleepTimerMenu = () => setSleepMenuOpen(true);

  const activeQuote =
    activeLyricIndex >= 0
      ? lyrics?.synced[activeLyricIndex]?.text ?? null
      : lyrics?.synced[0]?.text ?? null;

  return (
    <Animated.View
      entering={SlideInDown.duration(220)}
      exiting={SlideOutDown.duration(180)}
      style={[
        StyleSheet.absoluteFill,
        { zIndex: 45, elevation: 20, backgroundColor: activeTheme.colors.bg.base },
      ]}
    >
      <GestureDetector gesture={sheetDismissGesture}>
        <Animated.View
          style={[
            styles.root,
            { backgroundColor: activeTheme.colors.bg.base },
            animatedSheetStyle,
          ]}
        >
          <LinearGradient
            colors={[
              `${glowPrimary}38`,
              `${glowSecondary}A6`,
              activeTheme.colors.bg.base,
            ]}
            locations={[0, 0.42, 0.9]}
            style={StyleSheet.absoluteFill}
          />

          <View
            style={[
              styles.safeBody,
              { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 20 },
            ]}
          >
            {/* Minimal Drag Handle + Header */}
            <View style={styles.grabber} />
            <View style={styles.header}>
              <Pressable onPress={() => setOpen(false)} hitSlop={12} style={styles.headerSideBtn}>
                <ChevronDown size={24} color={activeTheme.colors.text.secondary} />
              </Pressable>

              <Text style={[styles.nowPlayingEyebrow, { color: activeTheme.colors.text.muted }]}>
                NOW PLAYING
              </Text>

              <View
                style={[
                  styles.qualityPill,
                  {
                    backgroundColor: activeTheme.colors.glass.surface,
                    borderColor: activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <Text style={[styles.qualityText, { color: activeTheme.colors.text.primary }]}>
                  {isDownloaded ? `${currentTrack.qualityLabel} • OFFLINE` : currentTrack.qualityLabel}
                </Text>
              </View>
            </View>

            {/* Main Viewport: Artwork / Synced Lyrics / Queue Drawer */}
            <View style={styles.centerStage}>
              {panelMode === "art" && (
                <View
                  style={[
                    styles.artworkCard,
                    {
                      backgroundColor: activeTheme.colors.bg.elevated,
                      shadowColor: glowPrimary,
                    },
                  ]}
                >
                  {currentTrack.coverUrl ? (
                    <Image
                      source={{ uri: currentTrack.coverUrl }}
                      style={styles.artwork}
                      contentFit="contain"
                      transition={250}
                    />
                  ) : (
                    <View style={[styles.artwork, styles.artworkPlaceholder]}>
                      <Music2 size={64} color={activeTheme.colors.text.muted} />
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
                    <ActivityIndicator color={activeTheme.colors.text.primary} style={{ marginTop: 40 }} />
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
                              active && {
                                color: activeTheme.colors.text.primary,
                                fontSize: 22,
                              },
                            ]}
                          >
                            {line.text}
                          </Text>
                        </Pressable>
                      );
                    })
                  ) : lyrics?.plain ? (
                    <Text style={[styles.lyricPlain, { color: activeTheme.colors.text.secondary }]}>
                      {lyrics.plain}
                    </Text>
                  ) : (
                    <Text style={[styles.emptyPanelText, { color: activeTheme.colors.text.muted }]}>
                      No synced or plain lyrics found on LRCLIB for this track.
                    </Text>
                  )}
                </ScrollView>
              )}

              {panelMode === "queue" && (
                <ScrollView style={styles.queueBox} showsVerticalScrollIndicator={false}>
                  <Text style={[styles.queueTitle, { color: activeTheme.colors.text.primary }]}>
                    Up Next ({queue.length})
                  </Text>
                  {queue.map((item, idx) => {
                    const isCurr = item.key === currentTrack.key;
                    return (
                      <Pressable
                        key={`${item.key}-${idx}`}
                        onPress={() => audioPlayer.skipToQueueIndex(idx)}
                        style={[
                          styles.queueRow,
                          isCurr && { backgroundColor: activeTheme.colors.glass.surface },
                        ]}
                      >
                        <Text style={[styles.queueIdx, { color: activeTheme.colors.text.muted }]}>
                          {idx + 1}
                        </Text>
                        <View style={{ flex: 1 }}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.queueItemTitle,
                              { color: isCurr ? glowPrimary : activeTheme.colors.text.primary },
                            ]}
                          >
                            {item.title}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[styles.queueItemArtist, { color: activeTheme.colors.text.secondary }]}
                          >
                            {item.artist}
                          </Text>
                        </View>
                        <Text style={[styles.queueDur, { color: activeTheme.colors.text.muted }]}>
                          {formatDuration(item.duration)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            {/* Minimal Track Meta & Favorite */}
            <View style={styles.metaRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text numberOfLines={1} style={[styles.trackTitle, { color: activeTheme.colors.text.primary }]}>
                  {currentTrack.title}
                </Text>
                <Text numberOfLines={1} style={[styles.trackArtist, { color: activeTheme.colors.text.secondary }]}>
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
                  size={22}
                  color={favorited ? activeTheme.colors.accent.danger : activeTheme.colors.text.secondary}
                  fill={favorited ? activeTheme.colors.accent.danger : "transparent"}
                />
              </Pressable>
            </View>

            {/* Whisper-Thin Interactive Scrubber */}
            <View style={styles.scrubberWrap}>
              <GestureDetector gesture={scrubGesture}>
                <View
                  collapsable={false}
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
                        { backgroundColor: glowPrimary },
                      ]}
                    />
                  </View>
                </View>
              </GestureDetector>
              <View style={styles.timeRow}>
                <Text style={[styles.timeText, { color: activeTheme.colors.text.muted }]}>
                  {formatDuration(displayedPosition)}
                </Text>
                <Text style={[styles.timeText, { color: activeTheme.colors.text.muted }]}>
                  {formatDuration(currentDuration)}
                </Text>
              </View>
            </View>

            {/* Airy Minimalist Transport Row */}
            <View style={styles.transport}>
              <Pressable
                onPress={() => audioPlayer.shuffleUpcoming()}
                hitSlop={12}
                style={styles.secondaryCtrl}
              >
                <Shuffle size={19} color={activeTheme.colors.text.secondary} />
              </Pressable>

              <Pressable
                onPress={() => {
                  audioPlayer.previous();
                  if (jamRoom) jamClient.previous();
                }}
                hitSlop={12}
              >
                <SkipBack
                  size={26}
                  color={activeTheme.colors.text.primary}
                  fill={activeTheme.colors.text.primary}
                />
              </Pressable>

              <Pressable
                onPress={() => {
                  audioPlayer.togglePlayPause(isPlaying);
                  if (jamRoom) jamClient.togglePlay(isPlaying);
                }}
                style={[styles.playButton, { backgroundColor: activeTheme.colors.text.primary }]}
              >
                {isTrackLoading ? (
                  <ActivityIndicator size="small" color={activeTheme.colors.bg.base} />
                ) : isPlaying ? (
                  <Pause
                    size={26}
                    color={activeTheme.colors.bg.base}
                    fill={activeTheme.colors.bg.base}
                  />
                ) : (
                  <Play
                    size={26}
                    color={activeTheme.colors.bg.base}
                    fill={activeTheme.colors.bg.base}
                    style={{ marginLeft: 3 }}
                  />
                )}
              </Pressable>

              <Pressable
                onPress={() => {
                  audioPlayer.next();
                  if (jamRoom) jamClient.next();
                }}
                hitSlop={12}
              >
                <SkipForward
                  size={26}
                  color={activeTheme.colors.text.primary}
                  fill={activeTheme.colors.text.primary}
                />
              </Pressable>

              <Pressable
                onPress={async () => {
                  const next = await audioPlayer.cycleRepeatMode();
                  setRepeatMode(next);
                }}
                hitSlop={12}
                style={styles.secondaryCtrl}
              >
                {repeatMode === RepeatMode.Track ? (
                  <Repeat1 size={19} color={glowPrimary} />
                ) : (
                  <Repeat
                    size={19}
                    color={
                      repeatMode === RepeatMode.Queue
                        ? glowPrimary
                        : activeTheme.colors.text.secondary
                    }
                  />
                )}
              </Pressable>
            </View>

            {/* Minimal Bottom Utility Pills */}
            <View style={styles.bottomActions}>
              <Pressable
                onPress={() => setPanelMode((m) => (m === "lyrics" ? "art" : "lyrics"))}
                style={[
                  styles.utilityBtn,
                  {
                    backgroundColor:
                      panelMode === "lyrics"
                        ? `${glowPrimary}28`
                        : activeTheme.colors.glass.surface,
                    borderColor:
                      panelMode === "lyrics"
                        ? `${glowPrimary}66`
                        : activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <Mic2 size={14} color={panelMode === "lyrics" ? glowPrimary : activeTheme.colors.text.secondary} />
                <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                  Lyrics
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setPanelMode((m) => (m === "queue" ? "art" : "queue"))}
                style={[
                  styles.utilityBtn,
                  {
                    backgroundColor:
                      panelMode === "queue"
                        ? `${glowPrimary}28`
                        : activeTheme.colors.glass.surface,
                    borderColor:
                      panelMode === "queue"
                        ? `${glowPrimary}66`
                        : activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <ListMusic size={14} color={panelMode === "queue" ? glowPrimary : activeTheme.colors.text.secondary} />
                <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                  Queue
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  if (isDownloaded) {
                    offlineManager.removeDownload(currentTrack.key);
                  } else {
                    offlineManager.downloadTrack(currentTrack);
                  }
                }}
                style={[
                  styles.utilityBtn,
                  {
                    backgroundColor: activeTheme.colors.glass.surface,
                    borderColor: activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                {downloadPct !== undefined ? (
                  <ActivityIndicator size="small" color={activeTheme.colors.text.primary} />
                ) : isDownloaded ? (
                  <CheckCircle2 size={14} color={activeTheme.colors.accent.success} />
                ) : (
                  <Download size={14} color={activeTheme.colors.text.secondary} />
                )}
                <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                  {isDownloaded ? "Offline" : "Download"}
                </Text>
              </Pressable>

              {!isStandaloneYtm && currentTrack.sourceType === "ytm" && currentTrack.ytmVideoId && (
                <Pressable
                  onPress={handleSaveToServer}
                  disabled={savingToServer || savedToServerDone}
                  style={[
                    styles.utilityBtn,
                    {
                      backgroundColor: activeTheme.colors.glass.surface,
                      borderColor: savedToServerDone
                        ? `${activeTheme.colors.accent.success}55`
                        : activeTheme.colors.glass.borderSubtle,
                    },
                  ]}
                >
                  {savingToServer ? (
                    <ActivityIndicator size="small" color={glowPrimary} />
                  ) : (
                    <HardDriveDownload
                      size={14}
                      color={
                        savedToServerDone
                          ? activeTheme.colors.accent.success
                          : glowPrimary
                      }
                    />
                  )}
                  <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                    {savedToServerDone ? "Saved" : savingToServer ? "Saving..." : "Save"}
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={openSleepTimerMenu}
                style={[
                  styles.utilityBtn,
                  {
                    backgroundColor:
                      sleepTimerEndsAt !== null
                        ? `${glowPrimary}28`
                        : activeTheme.colors.glass.surface,
                    borderColor:
                      sleepTimerEndsAt !== null
                        ? `${glowPrimary}66`
                        : activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <Moon
                  size={14}
                  color={sleepTimerEndsAt !== null ? glowPrimary : activeTheme.colors.text.secondary}
                />
                <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                  {sleepTimerEndsAt === -1
                    ? "Track End"
                    : sleepTimerEndsAt
                      ? `${Math.max(1, Math.ceil((sleepTimerEndsAt - Date.now()) / 60_000))}m`
                      : "Sleep"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setShareOpen(true)}
                style={[
                  styles.utilityBtn,
                  {
                    backgroundColor: activeTheme.colors.glass.surface,
                    borderColor: activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <Share2 size={14} color={activeTheme.colors.text.secondary} />
                <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                  Share
                </Text>
              </Pressable>

              {(isDownloaded || currentTrack.trackId) && (
                <Pressable
                  onPress={() =>
                    promptTrackManageActions(currentTrack, {
                      onRemovedFromServer: () => setOpen(false),
                    })
                  }
                  style={[
                    styles.utilityBtn,
                    {
                      backgroundColor: activeTheme.colors.glass.surface,
                      borderColor: activeTheme.colors.glass.borderSubtle,
                    },
                  ]}
                >
                  <Trash2 size={14} color={activeTheme.colors.text.secondary} />
                  <Text style={[styles.utilityText, { color: activeTheme.colors.text.primary }]}>
                    Manage
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </Animated.View>
      </GestureDetector>

      <ShareCardModal
        visible={shareOpen}
        track={currentTrack}
        lyricQuote={activeQuote}
        onClose={() => setShareOpen(false)}
      />

      <Modal
        visible={sleepMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSleepMenuOpen(false)}
      >
        <Pressable
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.68)",
            justifyContent: "center",
            paddingHorizontal: 28,
          }}
          onPress={() => setSleepMenuOpen(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              backgroundColor: activeTheme.colors.bg.elevated,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: activeTheme.colors.glass.border,
              padding: 18,
              gap: 8,
            }}
          >
            <Text style={{ color: activeTheme.colors.text.primary, fontSize: 17, fontWeight: "700", marginBottom: 4 }}>
              Sleep Timer
            </Text>
            {(
              [
                { label: "15 Minutes", value: 15 },
                { label: "30 Minutes", value: 30 },
                { label: "45 Minutes", value: 45 },
                { label: "60 Minutes", value: 60 },
                { label: "End of Current Track", value: "end_of_track" },
              ] as const
            ).map((opt) => (
              <Pressable
                key={String(opt.value)}
                onPress={() => {
                  audioPlayer.setSleepTimer(opt.value);
                  setSleepMenuOpen(false);
                }}
                style={{
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  borderRadius: 12,
                  backgroundColor: activeTheme.colors.glass.surface,
                }}
              >
                <Text style={{ color: activeTheme.colors.text.primary, fontSize: 14.5, fontWeight: "600" }}>
                  {opt.label}
                </Text>
              </Pressable>
            ))}
            {sleepTimerEndsAt !== null && (
              <Pressable
                onPress={() => {
                  audioPlayer.setSleepTimer(null);
                  setSleepMenuOpen(false);
                }}
                style={{
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  borderRadius: 12,
                  backgroundColor: "rgba(239, 68, 68, 0.14)",
                }}
              >
                <Text style={{ color: activeTheme.colors.accent.danger, fontSize: 14.5, fontWeight: "700" }}>
                  Turn Off Timer
                </Text>
              </Pressable>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeBody: {
    flex: 1,
    paddingHorizontal: 24,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.22)",
    marginBottom: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerSideBtn: {
    width: 34,
    height: 34,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  nowPlayingEyebrow: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 1.4,
  },
  qualityPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
  },
  qualityText: {
    ...theme.typography.micro,
  },
  centerStage: {
    flex: 1,
    justifyContent: "center",
    marginVertical: 20,
  },
  artworkCard: {
    alignSelf: "center",
    width: "100%",
    aspectRatio: 1,
    maxWidth: 332,
    borderRadius: 24,
    overflow: "hidden",
    shadowOpacity: 0.38,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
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
  lyricPlain: {
    fontSize: 16,
    lineHeight: 24,
  },
  emptyPanelText: {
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
  queueIdx: {
    width: 22,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  queueItemTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  queueItemArtist: {
    fontSize: 12,
  },
  queueDur: {
    fontSize: 12,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  trackTitle: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  trackArtist: {
    fontSize: 14,
    marginTop: 3,
  },
  scrubberWrap: {
    marginBottom: 16,
  },
  scrubHitArea: {
    paddingVertical: 14,
  },
  scrubTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.16)",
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
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  transport: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    marginBottom: 22,
  },
  secondaryCtrl: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  playButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  bottomActions: {
    flexDirection: "row",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  utilityBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
  },
  utilityText: {
    fontSize: 12,
    fontWeight: "600",
  },
});
