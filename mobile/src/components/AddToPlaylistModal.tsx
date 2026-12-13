import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, ListPlus, Music2, Plus, X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi } from "../api/client";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import type { PlaylistDTO } from "../types/music";

export const AddToPlaylistModal: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const track = useAppStore((s) => s.playlistPickerTrack);
  const setPlaylistPickerTrack = useAppStore((s) => s.setPlaylistPickerTrack);

  const [playlists, setPlaylists] = useState<PlaylistDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!track) return;
    setLoading(true);
    kuroApi
      .getPlaylists()
      .then(setPlaylists)
      .catch(() => setPlaylists([]))
      .finally(() => setLoading(false));
  }, [track?.key]);

  if (!track) return null;

  const close = () => {
    setNewName("");
    setPlaylistPickerTrack(null);
  };

  const handleSelectPlaylist = async (pl: PlaylistDTO) => {
    if (savingId) return;
    setSavingId(pl.id);
    try {
      await kuroApi.addTrackToPlaylist(pl.id, track);
      Alert.alert("Added to Playlist", `"${track.title}" added to ${pl.name}.`);
      close();
    } catch {
      Alert.alert("Error", "Could not add track to playlist.");
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateAndAdd = async () => {
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const created = await kuroApi.createPlaylist(clean);
      await kuroApi.addTrackToPlaylist(created.id, track);
      Alert.alert("Playlist Created", `Added "${track.title}" to ${created.name}.`);
      close();
    } catch {
      Alert.alert("Error", "Could not create playlist.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: activeTheme.colors.bg.elevated,
              borderColor: activeTheme.colors.glass.border,
              paddingBottom: Math.max(insets.bottom + 18, 24),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.title}>Add to Playlist</Text>
              <Text numberOfLines={1} style={styles.subtitle}>
                {track.title} • {track.artist}
              </Text>
            </View>
            <Pressable onPress={close} hitSlop={10}>
              <X size={21} color={theme.colors.text.primary} />
            </Pressable>
          </View>

          <View style={styles.createRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="New playlist name..."
              placeholderTextColor={theme.colors.text.muted}
              returnKeyType="done"
              onSubmitEditing={handleCreateAndAdd}
              style={[
                styles.input,
                {
                  backgroundColor: activeTheme.colors.bg.base,
                  borderColor: activeTheme.colors.glass.borderSubtle,
                },
              ]}
            />
            <Pressable
              onPress={handleCreateAndAdd}
              disabled={!newName.trim() || creating}
              style={[
                styles.createBtn,
                { backgroundColor: activeTheme.colors.accent.default },
                (!newName.trim() || creating) && { opacity: 0.45 },
              ]}
            >
              {creating ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Plus size={15} color="#FFFFFF" />
                  <Text style={styles.createBtnText}>Create</Text>
                </>
              )}
            </Pressable>
          </View>

          {loading ? (
            <ActivityIndicator
              color={activeTheme.colors.accent.default}
              style={{ marginVertical: 24 }}
            />
          ) : playlists.length === 0 ? (
            <View style={styles.emptyBox}>
              <ListPlus size={24} color={theme.colors.text.muted} />
              <Text style={styles.emptyText}>
                No playlists yet. Enter a name above to create your first playlist.
              </Text>
            </View>
          ) : (
            <ScrollView style={{ maxHeight: 300 }} nestedScrollEnabled>
              {playlists.map((pl) => (
                <Pressable
                  key={pl.id}
                  onPress={() => handleSelectPlaylist(pl)}
                  style={[
                    styles.playlistRow,
                    { borderColor: activeTheme.colors.glass.borderSubtle },
                  ]}
                >
                  <View
                    style={[
                      styles.iconWrap,
                      { backgroundColor: activeTheme.colors.bg.base },
                    ]}
                  >
                    <Music2 size={17} color={activeTheme.colors.accent.default} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={styles.plName}>
                      {pl.name}
                    </Text>
                    <Text style={styles.plCount}>{pl.item_count} tracks</Text>
                  </View>
                  {savingId === pl.id ? (
                    <ActivityIndicator size="small" color={activeTheme.colors.accent.default} />
                  ) : (
                    <Check size={16} color={theme.colors.text.muted} />
                  )}
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.68)",
  },
  sheet: {
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 18,
    fontWeight: "700",
  },
  subtitle: {
    color: theme.colors.text.secondary,
    fontSize: 12.5,
    marginTop: 2,
  },
  createRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.colors.text.primary,
    fontSize: 13.5,
  },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 14,
    borderRadius: theme.radius.md,
    justifyContent: "center",
  },
  createBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
  emptyBox: {
    alignItems: "center",
    paddingVertical: 24,
    gap: 8,
  },
  emptyText: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    textAlign: "center",
  },
  playlistRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  plName: {
    color: theme.colors.text.primary,
    fontSize: 14.5,
    fontWeight: "600",
  },
  plCount: {
    color: theme.colors.text.muted,
    fontSize: 12,
    marginTop: 2,
  },
});
