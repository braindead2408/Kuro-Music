import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as FileSystem from "expo-file-system";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Music2, Share2, X } from "lucide-react-native";
import {
  hasNativeAudioFx,
  renderNativeStoryCard,
  shareNativeImageUri,
} from "../../modules/kuro-audio-fx";
import { useAppStore } from "../store/useAppStore";
import { telemetry } from "../services/telemetry";
import { theme, useTheme } from "../theme/tokens";
import type { UnifiedTrack } from "../types/music";
import { KuroLogo } from "./KuroLogo";

interface ShareCardModalProps {
  visible: boolean;
  track: UnifiedTrack | null;
  lyricQuote?: string | null;
  onClose: () => void;
}

export const ShareCardModal: React.FC<ShareCardModalProps> = ({
  visible,
  track,
  lyricQuote,
  onClose,
}) => {
  const activeTheme = useTheme();
  const ambientPalette = useAppStore((s) => s.ambientPalette);
  const dynamicAlbumGlow = useAppStore((s) => s.dynamicAlbumGlow);
  const [sharing, setSharing] = useState(false);

  if (!track) return null;

  const glowPrimary = dynamicAlbumGlow
    ? ambientPalette.primary
    : activeTheme.colors.accent.default;
  const glowSecondary = dynamicAlbumGlow
    ? ambientPalette.secondary
    : activeTheme.colors.accent.glowSecondary;

  const cleanQuote = lyricQuote?.trim() || "";

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    telemetry.track({
      type: "share_card",
      track_key: track.key,
      title: track.title,
      artist: track.artist,
    });
    const caption = cleanQuote
      ? `"${cleanQuote}"\n\n♪ ${track.title} — ${track.artist}\nPlayed on Kuro Music`
      : `Listening to ${track.title} — ${track.artist} on Kuro Music`;

    try {
      if (hasNativeAudioFx()) {
        const destUri = `${FileSystem.cacheDirectory ?? ""}kuro_story_card.png`;
        const renderedUri = await renderNativeStoryCard({
          title: track.title,
          artist: track.artist,
          lyricQuote: cleanQuote || undefined,
          coverUrl: track.coverUrl ?? track.coverThumbUrl ?? undefined,
          primaryHex: glowPrimary,
          secondaryHex: glowSecondary,
          destUri,
        });

        if (renderedUri) {
          const contentUri = await FileSystem.getContentUriAsync(renderedUri);
          const opened = await shareNativeImageUri(contentUri, caption);
          if (opened) {
            setSharing(false);
            return;
          }
        }
      }

      await Share.share({
        title: `${track.title} — ${track.artist}`,
        message: caption,
      });
    } catch {
      Alert.alert("Share Failed", "Could not share story card.");
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.container}>
          <View style={styles.topRow}>
            <Text style={styles.heading}>Share Story Card</Text>
            <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
              <X size={20} color={theme.colors.text.primary} />
            </Pressable>
          </View>

          <LinearGradient
            colors={[glowSecondary, "#09090B"]}
            start={{ x: 0.2, y: 0 }}
            end={{ x: 0.8, y: 1 }}
            style={[styles.card, { borderColor: `${glowPrimary}55` }]}
          >
            {track.coverUrl || track.coverThumbUrl ? (
              <Image
                source={{ uri: track.coverUrl ?? track.coverThumbUrl ?? undefined }}
                style={styles.cover}
                contentFit="cover"
              />
            ) : (
              <View style={[styles.cover, styles.coverFallback]}>
                <Music2 size={42} color={theme.colors.text.muted} />
              </View>
            )}

            <Text numberOfLines={2} style={styles.title}>
              {track.title}
            </Text>
            <Text numberOfLines={1} style={styles.artist}>
              {track.artist}
            </Text>

            {cleanQuote.length > 0 && (
              <View style={styles.quoteBox}>
                <Text numberOfLines={3} style={styles.quoteText}>
                  “{cleanQuote}”
                </Text>
              </View>
            )}

            <View style={styles.brandFooter}>
              <KuroLogo size={26} />
              <View>
                <Text style={[styles.brandName, { color: glowPrimary }]}>KURO MUSIC</Text>
                <Text style={styles.credit}>Ad-Free Minimalist Player</Text>
              </View>
            </View>
          </LinearGradient>

          <Pressable
            onPress={handleShare}
            disabled={sharing}
            style={[styles.shareBtn, { backgroundColor: activeTheme.colors.accent.default }]}
          >
            {sharing ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Share2 size={18} color="#FFFFFF" />
                <Text style={styles.shareBtnText}>Share to Twitter / Instagram / Apps</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.84)",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  container: {
    width: "100%",
    maxWidth: 380,
    alignSelf: "center",
    gap: 14,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heading: {
    color: theme.colors.text.primary,
    fontSize: 18,
    fontWeight: "700",
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: theme.colors.glass.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 20,
    alignItems: "center",
    gap: 10,
  },
  cover: {
    width: 196,
    height: 196,
    borderRadius: 16,
    backgroundColor: "#141418",
    marginBottom: 4,
  },
  coverFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 18,
    fontWeight: "800",
    textAlign: "center",
  },
  artist: {
    color: theme.colors.text.secondary,
    fontSize: 13.5,
    fontWeight: "600",
    textAlign: "center",
  },
  quoteBox: {
    width: "100%",
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.07)",
  },
  quoteText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontStyle: "italic",
    textAlign: "center",
    lineHeight: 19,
  },
  brandFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.1)",
    width: "100%",
    justifyContent: "center",
  },
  brandName: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  credit: {
    color: theme.colors.text.muted,
    fontSize: 11,
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: theme.radius.lg,
  },
  shareBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
});
