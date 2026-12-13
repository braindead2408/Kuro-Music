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

  const handleSubmit = async (autoDownload: boolean) => {
    if (offlineOnlyMode) {
      Alert.alert(
        "Offline Mode Active",
        "Turn off Offline Airplane Mode in Settings to fetch playlists from links."
      );
      return;
    }

    const playlistId = extractYtmPlaylistId(urlInput);
    if (!playlistId) {
      Alert.alert(
        "Invalid Playlist Link",
        "Paste a YouTube or YouTube Music playlist URL containing ?list=... or a valid playlist ID."
      );
      return;
    }

    setBusyMode(autoDownload ? "download" : "open");
    try {
      const detail = await kuroApi.getYtmPlaylistDetail(playlistId);
      setUrlInput("");
      onPlaylistLoaded(detail, autoDownload);
    } catch {
      Alert.alert(
        "Playlist Not Loaded",
        "Could not fetch tracks from that playlist link. Check the URL and your server connection."
      );
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Link2 size={16} color={theme.colors.accent.default} />
        <Text style={styles.title}>Download Playlist by Link</Text>
      </View>
      <Text style={styles.subtitle}>
        {isStandaloneYtm
          ? "Paste a YouTube or YT Music playlist link to play or download offline to your phone."
          : "Paste a YouTube or YT Music playlist link to open or download all to your server & phone."}
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          value={urlInput}
          onChangeText={setUrlInput}
          placeholder="https://music.youtube.com/playlist?list=..."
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
    padding: 14,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "700",
  },
  subtitle: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 4,
    marginBottom: 10,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.colors.bg.base,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    borderRadius: theme.radius.md,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 10,
  },
  input: {
    flex: 1,
    color: theme.colors.text.primary,
    fontSize: 13,
  },
  btnRow: {
    flexDirection: "row",
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent.default,
  },
  primaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  disabledBtn: {
    opacity: 0.65,
  },
});
