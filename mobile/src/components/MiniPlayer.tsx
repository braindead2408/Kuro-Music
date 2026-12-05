import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { Music2, Pause, Play, SkipForward } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { State, usePlaybackState, useProgress } from "react-native-track-player";
import { audioPlayer } from "../services/audioPlayer";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";

export const MiniPlayer: React.FC = () => {
  const insets = useSafeAreaInsets();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const ambientPalette = useAppStore((s) => s.ambientPalette);
  const setNowPlayingOpen = useAppStore((s) => s.setNowPlayingOpen);
  const playbackState = usePlaybackState();
  const progress = useProgress(500);

  if (!currentTrack) return null;

  const isPlaying = playbackState.state === State.Playing;
  const pct =
    progress.duration > 0
      ? Math.min(100, Math.max(0, (progress.position / progress.duration) * 100))
      : 0;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { bottom: Math.max(insets.bottom, 12) + 72 }]}
    >
      <Pressable onPress={() => setNowPlayingOpen(true)}>
        <BlurView intensity={50} tint="dark" style={styles.blurCard}>
          <View
            style={[
              styles.inner,
              { borderColor: `${ambientPalette.primary}44` },
            ]}
          >
            {currentTrack.coverThumbUrl || currentTrack.coverUrl ? (
              <Image
                source={{ uri: currentTrack.coverThumbUrl ?? currentTrack.coverUrl ?? undefined }}
                style={styles.art}
                contentFit="cover"
              />
            ) : (
              <View style={[styles.art, styles.artFallback]}>
                <Music2 size={18} color={theme.colors.text.muted} />
              </View>
            )}

            <View style={styles.meta}>
              <Text numberOfLines={1} style={styles.title}>
                {currentTrack.title}
              </Text>
              <Text numberOfLines={1} style={styles.artist}>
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
                {isPlaying ? (
                  <Pause size={20} color={theme.colors.text.primary} fill={theme.colors.text.primary} />
                ) : (
                  <Play size={20} color={theme.colors.text.primary} fill={theme.colors.text.primary} />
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
                <SkipForward size={20} color={theme.colors.text.secondary} />
              </Pressable>
            </View>

            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${pct}%`, backgroundColor: ambientPalette.primary },
                ]}
              />
            </View>
          </View>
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
  blurCard: {
    borderRadius: theme.radius.lg,
    overflow: "hidden",
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  art: {
    width: 42,
    height: 42,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg.elevated,
    marginRight: 10,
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
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "600",
  },
  artist: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  ctrlBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  progressTrack: {
    position: "absolute",
    left: 10,
    right: 10,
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
