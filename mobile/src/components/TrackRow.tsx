import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { CheckCircle2, Download, MoreVertical, Music2 } from "lucide-react-native";
import { promptTrackManageActions } from "../services/trackActions";
import { useAppStore } from "../store/useAppStore";
import { formatDuration, theme } from "../theme/tokens";
import type { UnifiedTrack } from "../types/music";

interface TrackRowProps {
  track: UnifiedTrack;
  isActive?: boolean;
  onPress: () => void;
  onDownloadPress?: () => void;
  onManagePress?: () => void;
  onLongPress?: () => void;
}

export const TrackRow: React.FC<TrackRowProps> = React.memo(({
  track,
  isActive = false,
  onPress,
  onDownloadPress,
  onManagePress,
  onLongPress,
}) => {
  const isDownloaded = useAppStore((s) => Boolean(s.downloads[track.key]));
  const progress = useAppStore((s) => s.downloadProgress[track.key]);
  const isLoading = useAppStore((s) => s.loadingTrackKey === track.key);
  const handleManage = onManagePress ?? (() => promptTrackManageActions(track));

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress ?? handleManage}
      style={({ pressed }) => [
        styles.row,
        isActive && styles.activeRow,
        pressed && styles.pressedRow,
      ]}
    >
      <View style={styles.coverWrap}>
        {track.coverThumbUrl || track.coverUrl ? (
          <Image
            source={{ uri: track.coverThumbUrl ?? track.coverUrl ?? undefined }}
            style={styles.cover}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={120}
          />
        ) : (
          <View style={[styles.cover, styles.coverPlaceholder]}>
            <Music2 size={18} color={theme.colors.text.muted} />
          </View>
        )}
      </View>

      <View style={styles.meta}>
        <Text
          numberOfLines={1}
          style={[styles.title, isActive && { color: theme.colors.accent.default }]}
        >
          {track.title}
        </Text>
        <View style={styles.subRow}>
          <View
            style={[
              styles.badge,
              track.sourceType === "ytm" ? styles.badgeYtm : styles.badgeLocal,
            ]}
          >
            <Text style={styles.badgeText}>
              {track.sourceType === "ytm" ? "YTM" : "SERVER"}
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
          </Text>
        </View>
      </View>

      <View style={styles.right}>
        {isLoading ? (
          <ActivityIndicator size="small" color={theme.colors.accent.default} />
        ) : track.duration > 0 ? (
          <Text style={styles.duration}>{formatDuration(track.duration)}</Text>
        ) : null}
        {onDownloadPress && (
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              if (isDownloaded) {
                handleManage();
              } else {
                onDownloadPress();
              }
            }}
            hitSlop={10}
            style={styles.actionBtn}
          >
            {progress !== undefined ? (
              <ActivityIndicator size="small" color={theme.colors.accent.default} />
            ) : isDownloaded ? (
              <CheckCircle2 size={18} color={theme.colors.accent.success} />
            ) : (
              <Download size={17} color={theme.colors.text.secondary} />
            )}
          </Pressable>
        )}
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            handleManage();
          }}
          hitSlop={10}
          style={styles.actionBtn}
        >
          <MoreVertical size={17} color={theme.colors.text.muted} />
        </Pressable>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: theme.radius.md,
    marginBottom: 4,
  },
  activeRow: {
    backgroundColor: theme.colors.glass.surface,
  },
  pressedRow: {
    backgroundColor: theme.colors.bg.elevatedHover,
  },
  coverWrap: {
    marginRight: 12,
  },
  cover: {
    width: 48,
    height: 48,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg.elevated,
  },
  coverPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  meta: {
    flex: 1,
    justifyContent: "center",
    marginRight: 10,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.body,
    fontWeight: "600",
    marginBottom: 4,
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  badgeLocal: {
    backgroundColor: "rgba(139, 92, 246, 0.18)",
  },
  badgeYtm: {
    backgroundColor: "rgba(239, 68, 68, 0.18)",
  },
  badgeText: {
    color: theme.colors.text.primary,
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  artist: {
    color: theme.colors.text.secondary,
    ...theme.typography.caption,
    flexShrink: 1,
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  duration: {
    color: theme.colors.text.muted,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  actionBtn: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
});
