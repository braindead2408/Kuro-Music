import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import {
  Disc3,
  Heart,
  Link2,
  Music2,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi, mapYTMTrackToUnified } from "../api/client";
import { TrackRow } from "../components/TrackRow";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { theme } from "../theme/tokens";
import type {
  UnifiedTrack,
  YTMHomeHubDTO,
  YTMLibraryDTO,
  YTMPlaylistDetailDTO,
  YTMPlaylistSummaryDTO,
} from "../types/music";
import { YTMAuthWebViewModal } from "./YTMAuthWebViewModal";

const DEFAULT_MOOD_PILLS = ["Chill", "Workout", "Focus", "Late Night"];

export const YTMusicScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);

  const [hub, setHub] = useState<YTMHomeHubDTO | null>(null);
  const [library, setLibrary] = useState<YTMLibraryDTO | null>(null);
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<YTMPlaylistSummaryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Playlist detail sheet state
  const [activePlaylist, setActivePlaylist] = useState<YTMPlaylistDetailDTO | null>(null);
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [mirrorSaving, setMirrorSaving] = useState(false);

  const loadHub = useCallback(async () => {
    setLoading(true);
    try {
      const [hubRes, libRes, statusRes] = await Promise.all([
        kuroApi.getYtmHome(),
        kuroApi.getYtmLibrary().catch(() => null),
        kuroApi.getYtmAuthStatus().catch(() => null),
      ]);
      setHub(hubRes);
      if (libRes) setLibrary(libRes);
      if (statusRes) setYtmAuthState(statusRes.connected, statusRes.account_label);
    } catch {
      // Transient failure
    } finally {
      setLoading(false);
    }
  }, [setYtmAuthState]);

  useEffect(() => {
    loadHub();
  }, [loadHub]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadHub();
    setRefreshing(false);
  };

  const handleSelectMood = async (label: string) => {
    if (selectedMood === label) {
      setSelectedMood(null);
      setMoodPlaylists([]);
      return;
    }
    setSelectedMood(label);
    const match = hub?.moods.find((m) =>
      m.title.toLowerCase().includes(label.toLowerCase())
    );
    if (match) {
      try {
        const list = await kuroApi.getYtmMoodPlaylists(match.params);
        setMoodPlaylists(list);
      } catch {
        setMoodPlaylists([]);
      }
    } else {
      // Fallback: search mood mixes
      try {
        const tracks = await kuroApi.searchYTM(`${label} music mix`, 12);
        if (tracks.length > 0) {
          audioPlayer.playQueue(tracks, 0);
        }
      } catch {
        // Ignore
      }
    }
  };

  const openPlaylist = async (playlistId: string) => {
    setPlaylistLoading(true);
    try {
      const detail = await kuroApi.getYtmPlaylistDetail(playlistId);
      setActivePlaylist(detail);
    } catch {
      Alert.alert("Error", "Could not load YouTube Music playlist.");
    } finally {
      setPlaylistLoading(false);
    }
  };

  const handleToggleMirror = async (enabled: boolean) => {
    if (!activePlaylist || mirrorSaving) return;
    setMirrorSaving(true);
    try {
      const res = await kuroApi.toggleYtmPlaylistMirror(
        activePlaylist.playlist_id,
        enabled,
        activePlaylist.title
      );
      setActivePlaylist({ ...activePlaylist, auto_mirror: res.auto_mirror });
      if (enabled) {
        Alert.alert(
          "Auto-Mirror Enabled",
          `Syncing ${res.queued_tracks} new tracks with cover art & lyrics to your server.`
        );
      }
    } catch {
      Alert.alert("Mirror Failed", "Could not update playlist mirror setting.");
    } finally {
      setMirrorSaving(false);
    }
  };

  const likedTracks: UnifiedTrack[] = (library?.liked_songs ?? []).map(mapYTMTrackToUnified);
  const moodChipTitles =
    hub?.moods.length
      ? Array.from(
          new Set([
            ...DEFAULT_MOOD_PILLS,
            ...hub.moods.slice(0, 6).map((m) => m.title),
          ])
        )
      : DEFAULT_MOOD_PILLS;

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 14,
          paddingBottom: 175,
          paddingHorizontal: 18,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.text.primary}
          />
        }
      >
        <View style={styles.headerRow}>
          <View style={styles.titleWrap}>
            <Disc3 size={24} color="#EF4444" />
            <Text style={styles.title}>YT Music</Text>
          </View>
          <Pressable
            onPress={() => setAuthModalOpen(true)}
            style={styles.connectChip}
          >
            <Link2 size={14} color={theme.colors.text.primary} />
            <Text style={styles.connectChipText}>
              {ytmConnected ? "Synced" : "Connect Google"}
            </Text>
          </Pressable>
        </View>

        {/* Mood & Genre Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.moodRow}
        >
          {moodChipTitles.map((pill) => {
            const active = selectedMood === pill;
            return (
              <Pressable
                key={pill}
                onPress={() => handleSelectMood(pill)}
                style={[styles.moodPill, active && styles.moodPillActive]}
              >
                <Text style={[styles.moodText, active && styles.moodTextActive]}>
                  {pill}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {moodPlaylists.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{selectedMood} Mixes</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.cardRow}
            >
              {moodPlaylists.map((pl) => (
                <Pressable
                  key={pl.playlist_id}
                  onPress={() => openPlaylist(pl.playlist_id)}
                  style={styles.playlistCard}
                >
                  {pl.cover_url ? (
                    <Image source={{ uri: pl.cover_url }} style={styles.cardArt} contentFit="cover" />
                  ) : (
                    <View style={[styles.cardArt, styles.cardFallback]}>
                      <Music2 size={24} color={theme.colors.text.muted} />
                    </View>
                  )}
                  <Text numberOfLines={1} style={styles.cardTitle}>
                    {pl.title}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Connect Account CTA when unlinked */}
        {!ytmConnected && (
          <Pressable
            onPress={() => setAuthModalOpen(true)}
            style={styles.connectCard}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.connectTitle}>Sync Your Google Account</Text>
              <Text style={styles.connectSub}>
                Access Liked Songs, private playlists, two-way liking, and Auto-Mirror to Server.
              </Text>
            </View>
            <View style={styles.connectBtn}>
              <Text style={styles.connectBtnText}>Sign In</Text>
            </View>
          </Pressable>
        )}

        {loading && !hub && (
          <ActivityIndicator color={theme.colors.accent.default} style={{ marginVertical: 24 }} />
        )}

        {/* Synced Google Playlists */}
        {library && library.playlists.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Your Synced Playlists</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.cardRow}
            >
              {library.playlists.map((pl) => (
                <Pressable
                  key={pl.playlist_id}
                  onPress={() => openPlaylist(pl.playlist_id)}
                  style={styles.playlistCard}
                >
                  {pl.cover_url ? (
                    <Image source={{ uri: pl.cover_url }} style={styles.cardArt} contentFit="cover" />
                  ) : (
                    <View style={[styles.cardArt, styles.cardFallback]}>
                      <Music2 size={24} color={theme.colors.text.muted} />
                    </View>
                  )}
                  <Text numberOfLines={1} style={styles.cardTitle}>
                    {pl.title}
                  </Text>
                  <Text numberOfLines={1} style={styles.cardSub}>
                    {pl.auto_mirror ? "Auto-Mirrored • " : ""}
                    {pl.track_count ?? 0} tracks
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Liked Music */}
        {likedTracks.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Heart size={18} color="#EF4444" fill="#EF4444" />
                <Text style={styles.sectionTitle}>Liked Music</Text>
              </View>
              <Pressable
                onPress={() => audioPlayer.playQueue(likedTracks, 0)}
                style={styles.playAllBtn}
              >
                <Play size={12} color={theme.colors.bg.base} fill={theme.colors.bg.base} />
                <Text style={styles.playAllText}>Play All</Text>
              </Pressable>
            </View>
            {likedTracks.slice(0, 10).map((t, idx) => (
              <TrackRow
                key={t.key}
                track={t}
                isActive={currentTrack?.key === t.key}
                onPress={() => audioPlayer.playQueue(likedTracks, idx)}
                onDownloadPress={() => offlineManager.downloadTrack(t)}
              />
            ))}
          </View>
        )}

        {/* Personalized Home Shelves */}
        {hub?.shelves.map((shelf, sIdx) => {
          const shelfTracks = shelf.tracks.map(mapYTMTrackToUnified);
          return (
            <View key={`${shelf.title}-${sIdx}`} style={styles.section}>
              <Text style={styles.sectionTitle}>{shelf.title}</Text>
              {shelf.playlists.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.cardRow}
                >
                  {shelf.playlists.map((pl) => (
                    <Pressable
                      key={pl.playlist_id}
                      onPress={() => openPlaylist(pl.playlist_id)}
                      style={styles.playlistCard}
                    >
                      {pl.cover_url ? (
                        <Image
                          source={{ uri: pl.cover_url }}
                          style={styles.cardArt}
                          contentFit="cover"
                        />
                      ) : (
                        <View style={[styles.cardArt, styles.cardFallback]}>
                          <Music2 size={24} color={theme.colors.text.muted} />
                        </View>
                      )}
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {pl.title}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}

              {shelfTracks.slice(0, 6).map((t, idx) => (
                <TrackRow
                  key={`${shelf.title}-${t.key}-${idx}`}
                  track={t}
                  isActive={currentTrack?.key === t.key}
                  onPress={() => audioPlayer.playQueue(shelfTracks, idx)}
                  onDownloadPress={() => offlineManager.downloadTrack(t)}
                />
              ))}
            </View>
          );
        })}
      </ScrollView>

      {/* YTM Playlist Detail + Auto-Mirror to Server Modal */}
      <Modal
        visible={Boolean(activePlaylist) || playlistLoading}
        animationType="slide"
        transparent
        onRequestClose={() => setActivePlaylist(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: insets.bottom + 18 }]}>
            <View style={styles.modalHeader}>
              <Text numberOfLines={1} style={styles.modalTitle}>
                {activePlaylist?.title ?? "Loading Playlist..."}
              </Text>
              <Pressable onPress={() => setActivePlaylist(null)} hitSlop={10}>
                <X size={22} color={theme.colors.text.primary} />
              </Pressable>
            </View>

            {playlistLoading || !activePlaylist ? (
              <ActivityIndicator color={theme.colors.accent.default} style={{ marginVertical: 40 }} />
            ) : (
              <>
                <View style={styles.mirrorCard}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <RefreshCw size={15} color={theme.colors.accent.default} />
                      <Text style={styles.mirrorTitle}>Auto-Mirror to Server</Text>
                    </View>
                    <Text style={styles.mirrorSub}>
                      Automatically download tracks, cover art &amp; synced lyrics via yt-dlp
                    </Text>
                  </View>
                  <Switch
                    value={activePlaylist.auto_mirror}
                    onValueChange={handleToggleMirror}
                    disabled={mirrorSaving}
                    trackColor={{ false: "#27272A", true: theme.colors.accent.default }}
                    thumbColor="#FAFAFA"
                  />
                </View>

                <ScrollView style={{ maxHeight: 420 }}>
                  {activePlaylist.tracks.map((dto, idx) => {
                    const unified = mapYTMTrackToUnified(dto);
                    const queue = activePlaylist.tracks.map(mapYTMTrackToUnified);
                    return (
                      <View key={`${unified.key}-${idx}`} style={{ flexDirection: "row", alignItems: "center" }}>
                        <View style={{ flex: 1 }}>
                          <TrackRow
                            track={unified}
                            isActive={currentTrack?.key === unified.key}
                            onPress={() => audioPlayer.playQueue(queue, idx)}
                            onDownloadPress={() => offlineManager.downloadTrack(unified)}
                          />
                        </View>
                        {ytmConnected && unified.ytmVideoId && (
                          <Pressable
                            onPress={async () => {
                              try {
                                await kuroApi.removeYtmPlaylistItems(
                                  activePlaylist.playlist_id,
                                  [unified.ytmVideoId!]
                                );
                                setActivePlaylist({
                                  ...activePlaylist,
                                  tracks: activePlaylist.tracks.filter((_, i) => i !== idx),
                                });
                              } catch {
                                Alert.alert("Error", "Could not remove track from YT Music playlist.");
                              }
                            }}
                            hitSlop={8}
                            style={{ paddingHorizontal: 6 }}
                          >
                            <Trash2 size={15} color={theme.colors.text.muted} />
                          </Pressable>
                        )}
                      </View>
                    );
                  })}
                </ScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>

      <YTMAuthWebViewModal
        visible={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onConnected={loadHub}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  titleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  connectChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  connectChipText: {
    color: theme.colors.text.primary,
    fontSize: 12,
    fontWeight: "600",
  },
  moodRow: {
    gap: 8,
    paddingBottom: 14,
  },
  moodPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  moodPillActive: {
    backgroundColor: theme.colors.text.primary,
  },
  moodText: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    fontWeight: "600",
  },
  moodTextActive: {
    color: theme.colors.bg.base,
  },
  connectCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.32)",
    marginBottom: 18,
  },
  connectTitle: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
  },
  connectSub: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 4,
  },
  connectBtn: {
    backgroundColor: theme.colors.text.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius.pill,
  },
  connectBtnText: {
    color: theme.colors.bg.base,
    fontSize: 12,
    fontWeight: "700",
  },
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  sectionTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
    marginBottom: 10,
  },
  playAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: theme.colors.text.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
  },
  playAllText: {
    color: theme.colors.bg.base,
    fontSize: 12,
    fontWeight: "700",
  },
  cardRow: {
    gap: 12,
    paddingBottom: 6,
  },
  playlistCard: {
    width: 136,
  },
  cardArt: {
    width: 136,
    height: 136,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
    marginBottom: 8,
  },
  cardFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  cardSub: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: theme.colors.bg.elevated,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    padding: 18,
    borderTopWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  modalTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
    flex: 1,
    marginRight: 12,
  },
  mirrorCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.base,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    marginBottom: 12,
  },
  mirrorTitle: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "700",
  },
  mirrorSub: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    marginTop: 3,
  },
});
