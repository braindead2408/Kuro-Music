import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Download, Link2, X } from "lucide-react-native";
import { extractYtmPlaylistId, kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { telemetry } from "../services/telemetry";
import { extractSpotifyEmbedTarget } from "../services/ytmDirect";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";
import type { YTMPlaylistDetailDTO } from "../types/music";

interface PlaylistLinkCardProps {
  onPlaylistLoaded: (detail: YTMPlaylistDetailDTO, autoDownload: boolean) => void;
}

export const PlaylistLinkCard: React.FC<PlaylistLinkCardProps> = ({
  onPlaylistLoaded,
}) => {
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const [urlInput, setUrlInput] = useState("");
  const [busyMode, setBusyMode] = useState<"open" | "download" | null>(null);
  const [matchStatus, setMatchStatus] = useState<string | null>(null);

  const handleSubmit = async (autoDownload: boolean) => {
    if (offlineOnlyMode) {
      Alert.alert(
        "Offline Mode Active",
        "Turn off Offline Airplane Mode in Settings to fetch playlists from links."
      );
      return;
    }

    const trimmed = urlInput.trim();
    const spotifyTarget = extractSpotifyEmbedTarget(trimmed);
    const ytmPlaylistId = extractYtmPlaylistId(trimmed);

    if (!spotifyTarget && !ytmPlaylistId) {
      Alert.alert(
        "Invalid Playlist Link",
        "Paste a YouTube Music (?list=...) or public Spotify playlist/album link."
      );
      return;
    }

    setBusyMode(autoDownload ? "download" : "open");
    setMatchStatus(spotifyTarget ? "Reading Spotify playlist..." : null);
    try {
      const detail = spotifyTarget
        ? await kuroApi.importSpotifyPlaylist(trimmed, (matched, total, title) => {
            setMatchStatus(`Matching ${matched}/${total}: ${title}`);
          })
        : await kuroApi.getYtmPlaylistDetail(ytmPlaylistId!);

      if (spotifyTarget) {
        telemetry.track({ type: "spotify_import", query: detail.title });
      }
      setUrlInput("");
      setMatchStatus(null);
      onPlaylistLoaded(detail, autoDownload);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Could not fetch tracks from that playlist link.";
      Alert.alert("Playlist Not Loaded", msg);
    } finally {
      setBusyMode(null);
      setMatchStatus(null);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Link2 size={16} color={theme.colors.accent.default} />
        <Text style={styles.title}>Import YouTube or Spotify Link</Text>
      </View>
      <Text style={styles.subtitle}>
        {isStandaloneYtm
          ? "Paste any YouTube Music or public Spotify playlist/album link to play or download offline."
          : "Paste a YouTube Music or public Spotify playlist link to play or download to your server & phone."}
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="https://open.spotify.com/playlist/... or youtube.com/?list=..."
          placeholderTextColor={theme.colors.text.muted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => handleSubmit(false)}
          style={styles.input}
        />
        {urlInput.length > 0 && (
          <Pressable onPress={() => setUrlInput("")} hitSlop={8}>
            <X size={16} color={theme.colors.text.muted} />
          </Pressable>
        )}
      </View>

      {matchStatus && (
        <Text numberOfLines={1} style={styles.statusText}>
          {matchStatus}
        </Text>
      )}

      <View style={styles.btnRow}>
        <Pressable
          onPress={() => handleSubmit(false)}
          disabled={busyMode !== null}
          style={[styles.secondaryBtn, busyMode !== null && styles.disabledBtn]}
        >
          {busyMode === "open" ? (
            <ActivityIndicator size="small" color={theme.colors.text.primary} />
          ) : (
            <Text style={styles.secondaryBtnText}>Open Playlist</Text>
          )}
        </Pressable>

        <Pressable
          onPress={() => handleSubmit(true)}
          disabled={busyMode !== null}
          style={[styles.primaryBtn, busyMode !== null && styles.disabledBtn]}
        >
          {busyMode === "download" ? (
            <ActivityIndicator size="small" color={theme.colors.text.primary} />
          ) : (
            <>
              <Download size={14} color={theme.colors.text.primary} />
              <Text style={styles.primaryBtnText}>Download All</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.bg.elevated,
    borderRadius: theme.radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h3,
  },
  subtitle: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.bg.base,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  input: {
    flex: 1,
    color: theme.colors.text.primary,
    fontSize: 13,
    paddingVertical: 10,
  },
  statusText: {
    color: theme.colors.accent.default,
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
  },
  btnRow: {
    flexDirection: "row",
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    gap: 6,
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent.default,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  disabledBtn: {
    opacity: 0.6,
  },
});
