import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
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
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi, mapYTMTrackToUnified } from "../api/client";
import { KuroLogo } from "../components/KuroLogo";
import { isStandaloneYtm } from "../config/variant";
import { PlaylistLinkCard } from "../components/PlaylistLinkCard";
import { TrackRow } from "../components/TrackRow";
import { YTMPlaylistModal } from "../components/YTMPlaylistModal";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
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
  const activeTheme = useTheme();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);

  const [hub, setHub] = useState<YTMHomeHubDTO | null>(null);
  const [library, setLibrary] = useState<YTMLibraryDTO | null>(null);
  const [selectedMood, setSelectedMood] = useState<string | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<YTMPlaylistSummaryDTO[]>([]);
  const [moodLoading, setMoodLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  // Playlist detail sheet state
  const [activePlaylist, setActivePlaylist] = useState<YTMPlaylistDetailDTO | null>(null);
  const [playlistLoading, setPlaylistLoading] = useState(false);
  const [autoDownloadPlaylist, setAutoDownloadPlaylist] = useState(false);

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
  }, [loadHub, ytmConnected]);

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
    setMoodLoading(true);
    const match = hub?.moods.find((m) =>
      m.title.toLowerCase().includes(label.toLowerCase())
    );
    try {
      if (match) {
        const list = await kuroApi.getYtmMoodPlaylists(match.params);
        setMoodPlaylists(list);
      } else {
        const tracks = await kuroApi.searchYTM(`${label} music mix`, 12);
        if (tracks.length > 0) {
          audioPlayer.playQueue(tracks, 0);
        }
      }
    } catch {
      setMoodPlaylists([]);
    } finally {
      setMoodLoading(false);
    }
  };

  const openPlaylist = async (playlistId: string) => {
    setAutoDownloadPlaylist(false);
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
    <View style={[styles.root, { backgroundColor: activeTheme.colors.bg.base }]}>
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
            <KuroLogo size={30} />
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

        {/* Playlist URL -> Load or Download All */}
        <PlaylistLinkCard
          onPlaylistLoaded={(detail, autoDownload) => {
            setAutoDownloadPlaylist(autoDownload);
            setActivePlaylist(detail);
          }}
        />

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

        {moodLoading && (
          <ActivityIndicator
            color={activeTheme.colors.accent.default}
            style={{ marginBottom: 14 }}
          />
        )}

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
                {isStandaloneYtm
                  ? "Access Liked Songs, private playlists, and 1-tap liking."
                  : "Access Liked Songs, private playlists, two-way liking, and Auto-Mirror to Server."}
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

      <YTMPlaylistModal
        visible={Boolean(activePlaylist) || playlistLoading}
        playlist={activePlaylist}
        loading={playlistLoading}
        autoDownload={autoDownloadPlaylist}
        onClose={() => {
          setActivePlaylist(null);
          setAutoDownloadPlaylist(false);
        }}
        onPlaylistUpdated={setActivePlaylist}
      />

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
});
