import React from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Music2, Pause, Play, SkipForward } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { State, usePlaybackState, useProgress } from "react-native-track-player";
import { audioPlayer } from "../services/audioPlayer";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";

export const MiniPlayer: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const ambientPalette = useAppStore((s) => s.ambientPalette);
  const dynamicAlbumGlow = useAppStore((s) => s.dynamicAlbumGlow);
  const loadingTrackKey = useAppStore((s) => s.loadingTrackKey);
  const setNowPlayingOpen = useAppStore((s) => s.setNowPlayingOpen);
  const playbackState = usePlaybackState();
  const progress = useProgress(500);

  if (!currentTrack) return null;

  const isLoading = loadingTrackKey === currentTrack.key;
  const isPlaying = playbackState.state === State.Playing;
  const effectiveDuration =
    progress.duration > 0 ? progress.duration : currentTrack.duration;
  const pct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (progress.position / effectiveDuration) * 100))
      : 0;
  const accentColor = dynamicAlbumGlow
    ? ambientPalette.primary
    : activeTheme.colors.accent.default;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { bottom: Math.max(insets.bottom, 12) + 72 }]}
    >
      <Pressable onPress={() => setNowPlayingOpen(true)} style={styles.pressWrap}>
        <BlurView intensity={Platform.OS === "ios" ? 75 : 22} tint="dark" style={styles.blurCard}>
          <LinearGradient
            colors={[activeTheme.colors.glass.playerTop, activeTheme.colors.glass.playerBottom]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={[
              styles.inner,
              {
                borderColor: `${accentColor}38`,
              },
            ]}
          >
            {currentTrack.coverUrl || currentTrack.coverThumbUrl ? (
              <Image
                source={{ uri: currentTrack.coverUrl ?? currentTrack.coverThumbUrl ?? undefined }}
                style={[styles.art, { backgroundColor: activeTheme.colors.bg.elevated }]}
                contentFit="contain"
              />
            ) : (
              <View style={[styles.art, styles.artFallback, { backgroundColor: activeTheme.colors.bg.elevated }]}>
                <Music2 size={16} color={activeTheme.colors.text.muted} />
              </View>
            )}

            <View style={styles.meta}>
              <Text numberOfLines={1} style={[styles.title, { color: activeTheme.colors.text.primary }]}>
                {currentTrack.title}
              </Text>
              <Text numberOfLines={1} style={[styles.artist, { color: activeTheme.colors.text.secondary }]}>
                {currentTrack.artist}
              </Text>
            </View>

            <View style={styles.controls}>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  audioPlayer.togglePlayPause(isPlaying);
                }}
                hitSlop={10}
                style={styles.ctrlBtn}
              >
                {isLoading ? (
                  <ActivityIndicator size="small" color={activeTheme.colors.text.primary} />
                ) : isPlaying ? (
                  <Pause
                    size={19}
                    color={activeTheme.colors.text.primary}
                    fill={activeTheme.colors.text.primary}
                  />
                ) : (
                  <Play
                    size={19}
                    color={activeTheme.colors.text.primary}
                    fill={activeTheme.colors.text.primary}
                  />
                )}
              </Pressable>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  audioPlayer.next();
                }}
                hitSlop={10}
                style={styles.ctrlBtn}
              >
                <SkipForward size={19} color={activeTheme.colors.text.secondary} />
              </Pressable>
            </View>

            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${pct}%`, backgroundColor: accentColor },
                ]}
              />
            </View>
          </LinearGradient>
        </BlurView>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 16,
    right: 16,
  },
  pressWrap: {
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  blurCard: {
    borderRadius: theme.radius.lg,
    overflow: "hidden",
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  art: {
    width: 40,
    height: 40,
    borderRadius: 10,
    marginRight: 11,
  },
  artFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  meta: {
    flex: 1,
    marginRight: 8,
  },
  title: {
    fontSize: 13.5,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  artist: {
    fontSize: 12,
    marginTop: 1,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ctrlBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  progressTrack: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 0,
    height: 2,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: 2,
  },
});
