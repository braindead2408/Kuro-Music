import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Download, Disc, ListPlus, Music2, Play, Radio, Settings, Sparkles } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  kuroApi,
  mapPlaylistItemToUnified,
  mapYTMTrackToUnified,
  resolveCoverUrl,
} from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { KuroLogo } from "../components/KuroLogo";
import { TrackRow } from "../components/TrackRow";
import { YTMPlaylistModal } from "../components/YTMPlaylistModal";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { promptTrackManageActions } from "../services/trackActions";
import { detectUserRegion } from "../services/ytmDirect";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import type {
  PlayHistoryDTO,
  PlaylistDTO,
  UnifiedTrack,
  YTMPlaylistDetailDTO,
} from "../types/music";

interface HomeScreenProps {
  onOpenSettings?: () => void;
  onOpenJam?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenSettings,
  onOpenJam,
}) => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const downloads = useAppStore((s) => s.downloads);
  const jamRoom = useAppStore((s) => s.jamRoom);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const ytmAccountLabel = useAppStore((s) => s.ytmAccountLabel);
  const localPlaylists = useAppStore((s) => s.localPlaylists);
  const localHistory = useAppStore((s) => s.localHistory);

  const [recentTracks, setRecentTracks] = useState<UnifiedTrack[]>([]);
  const [ytmTracks, setYtmTracks] = useState<UnifiedTrack[]>([]);
  const [ytmCollections, setYtmCollections] = useState<
    { playlist_id: string; title: string; subtitle?: string | null; cover_url?: string | null }[]
  >([]);
  const [activeYtmPlaylist, setActiveYtmPlaylist] = useState<YTMPlaylistDetailDTO | null>(null);
  const [ytmPlaylistLoading, setYtmPlaylistLoading] = useState(false);
  const [history, setHistory] = useState<PlayHistoryDTO[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistDTO[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);

  const profile = getActiveProfile();
  const userRegion = useMemo(() => detectUserRegion().gl, []);

  const loadData = useCallback(async () => {
    if (offlineOnlyMode || (!isStandaloneYtm && !profile)) return;
    try {
      const [hubRes, libRes, histRes, plRes, serverTracks] = await Promise.all([
        kuroApi.getYtmHome().catch(() => null),
        ytmConnected ? kuroApi.getYtmLibrary().catch(() => null) : Promise.resolve(null),
        kuroApi.getPlayHistory(12).catch(() => []),
        kuroApi.getPlaylists().catch(() => []),
        isStandaloneYtm
          ? Promise.resolve([])
          : kuroApi.getLibraryTracks({ sort: "recent", limit: 15 }).catch(() => []),
      ]);

      const collectedYtm: UnifiedTrack[] = [];
      const seenVid = new Set<string>();
      for (const liked of libRes?.liked_songs ?? []) {
        if (!seenVid.has(liked.video_id)) {
          seenVid.add(liked.video_id);
          collectedYtm.push(mapYTMTrackToUnified(liked));
        }
      }
      for (const shelf of hubRes?.shelves ?? []) {
        for (const t of shelf.tracks) {
          if (!seenVid.has(t.video_id)) {
            seenVid.add(t.video_id);
            collectedYtm.push(mapYTMTrackToUnified(t));
          }
        }
      }
      if (collectedYtm.length < 6) {
        const fallbackSongs = await kuroApi
          .searchYTM(ytmConnected ? "music mix" : "top hits", 16)
          .catch(() => []);
        for (const t of fallbackSongs) {
          const vid = t.ytmVideoId ?? t.key;
          if (!seenVid.has(vid)) {
            seenVid.add(vid);
            collectedYtm.push(t);
          }
        }
      }

      const collections: {
        playlist_id: string;
        title: string;
        subtitle?: string | null;
        cover_url?: string | null;
      }[] = [];
      const seenPl = new Set<string>();
      if (ytmConnected && libRes?.playlists.length) {
        for (const pl of libRes.playlists) {
          if (!seenPl.has(pl.playlist_id)) {
            seenPl.add(pl.playlist_id);
            collections.push({
              playlist_id: pl.playlist_id,
              title: pl.title,
              subtitle: pl.subtitle,
              cover_url: pl.cover_url,
            });
          }
        }
      }
      for (const shelf of hubRes?.shelves ?? []) {
        for (const pl of shelf.playlists) {
          if (!seenPl.has(pl.playlist_id)) {
            seenPl.add(pl.playlist_id);
            collections.push(pl);
          }
        }
      }

      setYtmTracks(collectedYtm.slice(0, 20));
      setYtmCollections(collections.slice(0, 14));
      setRecentTracks(isStandaloneYtm ? collectedYtm.slice(0, 20) : serverTracks);
      setHistory(histRes);
      setPlaylists(plRes);
    } catch {
      // Offline / transient network errors keep cached/empty view clean
    } finally {
      setInitialLoading(false);
    }
  }, [offlineOnlyMode, profile, ytmConnected]);

  const openYtmCollection = async (playlistId: string) => {
    setYtmPlaylistLoading(true);
    try {
      const detail = await kuroApi.getYtmPlaylistDetail(playlistId);
      setActiveYtmPlaylist(detail);
    } catch {
      Alert.alert("Error", "Could not load album or playlist.");
    } finally {
      setYtmPlaylistLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!isStandaloneYtm) return;
    setPlaylists(
      localPlaylists.map((pl) => ({
        id: pl.id,
        user_id: "local",
        name: pl.name,
        description: "Local YouTube Music playlist",
        is_public: false,
        item_count: pl.tracks.length,
        cover_urls: pl.tracks
          .map((t) => t.coverUrl)
          .filter((u): u is string => Boolean(u))
          .slice(0, 4),
        created_at: pl.createdAt,
        updated_at: pl.createdAt,
      }))
    );
  }, [localPlaylists]);

  useEffect(() => {
    if (!isStandaloneYtm) return;
    const nowIso = new Date().toISOString();
    setHistory(
      localHistory.slice(0, 12).map((t, idx) => ({
        id: idx + 1,
        source_type: t.sourceType,
        track_id: t.trackId ?? null,
        ytm_video_id: t.ytmVideoId ?? null,
        title: t.title,
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        cover_url: t.coverUrl ?? null,
        played_at: nowIso,
      }))
    );
  }, [localHistory]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const continueTracks = useMemo<UnifiedTrack[]>(() => {
    const seen = new Set<string>();
    const out: UnifiedTrack[] = [];
    for (const h of history) {
      const key =
        h.source_type === "local" && h.track_id
          ? `local:${h.track_id}`
          : `ytm:${h.ytm_video_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        sourceType: h.source_type,
        trackId: h.track_id ?? undefined,
        ytmVideoId: h.ytm_video_id ?? undefined,
        title: h.title,
        artist: h.artist,
        album: h.album ?? (h.source_type === "local" ? "Local Library" : "YouTube Music"),
        duration: h.duration ?? 0,
        coverUrl: resolveCoverUrl(h.cover_url, profile?.url),
        coverThumbUrl: resolveCoverUrl(h.cover_url, profile?.url),
        qualityLabel: h.source_type === "local" ? "SERVER" : "OPUS 160kbps",
      });
    }
    return out;
  }, [history, profile?.url]);

  const downloadedTracks = useMemo(
    () =>
      Object.values(downloads)
        .filter((d) => !d.accountId || !profile?.id || d.accountId === profile.id)
        .map((d) => d.track),
    [downloads, profile?.id]
  );

  const smartMixes = useMemo(() => {
    const hiRes = recentTracks.filter((t) =>
      /flac|wav/i.test(t.qualityLabel)
    );
    const discovery = [...continueTracks, ...recentTracks].slice(0, 12);
    return [
      ...(isStandaloneYtm
        ? [
            {
              id: "mix-ytm-picks",
              title: "YT Quick Picks",
              subtitle: `${recentTracks.length} recommended tracks`,
              tracks: recentTracks,
              accent: "#8B5CF6",
            },
          ]
        : [
            {
              id: "mix-hires",
              title: "Lossless Vault",
              subtitle: `${hiRes.length} FLAC & WAV tracks`,
              tracks: hiRes.length > 0 ? hiRes : recentTracks,
              accent: "#8B5CF6",
            },
          ]),
      {
        id: "mix-daily",
        title: "Kuro Daily Mix",
        subtitle: isStandaloneYtm
          ? "History + YouTube Music picks"
          : "History + new server additions",
        tracks: discovery,
        accent: "#38BDF8",
      },
      {
        id: "mix-offline",
        title: "Airplane Ready",
        subtitle: `${downloadedTracks.length} cached on device`,
        tracks: downloadedTracks,
        accent: "#22C55E",
      },
    ];
  }, [recentTracks, continueTracks, downloadedTracks]);

  const handleOpenPlaylist = async (pl: PlaylistDTO) => {
    try {
      const detail = await kuroApi.getPlaylistDetail(pl.id);
      const tracks = detail.items.map((item) =>
        mapPlaylistItemToUnified(item, profile?.url)
      );
      if (tracks.length === 0) {
        useAppStore.getState().showToast(`${pl.name} has no tracks yet`);
        return;
      }
      if (isStandaloneYtm || tracks.every((t) => Boolean(t.ytmVideoId))) {
        setActiveYtmPlaylist({
          playlist_id: pl.id,
          title: pl.name,
          description: detail.description,
          cover_url: detail.cover_urls[0] ?? tracks[0]?.coverUrl ?? null,
          track_count: tracks.length,
          auto_mirror: false,
          last_synced_at: detail.updated_at,
          tracks: tracks.map((t) => ({
            video_id: t.ytmVideoId ?? "",
            title: t.title,
            artist: t.artist,
            album: t.album,
            duration: t.duration > 0 ? t.duration : null,
            cover_url: t.coverUrl ?? null,
            is_explicit: false,
            saved_track_id: t.savedTrackId ?? null,
          })),
        });
        return;
      }
      Alert.alert(pl.name, `${tracks.length} tracks`, [
        { text: "Play All", onPress: () => audioPlayer.playQueue(tracks, 0) },
        {
          text: "Download All",
          onPress: async () => {
            const count = await offlineManager.downloadPlaylist(tracks);
            useAppStore.getState().showToast(`Downloaded ${count}/${tracks.length} tracks`);
          },
        },
        { text: "Cancel", style: "cancel" },
      ]);
    } catch {
      Alert.alert("Error", "Could not load playlist.");
    }
  };

  const handleCreatePlaylist = async () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    try {
      const created = await kuroApi.createPlaylist(name, "Unified Local + YT Music");
      setPlaylists((prev) => [created, ...prev]);
      setNewPlaylistName("");
      setCreatingPlaylist(false);
    } catch {
      Alert.alert("Error", "Failed to create playlist.");
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: activeTheme.colors.bg.base }]}>
    <ScrollView
      style={styles.root}
      contentContainerStyle={{
        paddingTop: insets.top + 16,
        paddingBottom: 170,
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
        <View style={styles.brandLeft}>
          <KuroLogo size={38} />
          <View>
            <Text style={styles.greeting}>Kuro Music</Text>
            <Text style={styles.subGreeting}>
              {offlineOnlyMode
                ? "Offline Airplane Mode"
                : isStandaloneYtm
                  ? ytmConnected
                    ? ytmAccountLabel ?? "YouTube Music Connected"
                    : "Standalone YouTube Music"
                  : `${profile?.name ?? "Server"} • ${profile?.username ?? ""}`}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {onOpenJam && (
            <Pressable
              onPress={onOpenJam}
              style={[
                styles.headerIconBtn,
                jamRoom && { borderColor: theme.colors.accent.success },
              ]}
            >
              <Radio
                size={18}
                color={jamRoom ? theme.colors.accent.success : theme.colors.text.primary}
              />
            </Pressable>
          )}
          {onOpenSettings && (
            <Pressable onPress={onOpenSettings} style={styles.headerIconBtn}>
              <Settings size={18} color={theme.colors.text.primary} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Smart Mixes */}
      <Text style={styles.sectionTitle}>Smart Mixes</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.horizontalRow}
      >
        {smartMixes.map((mix) => (
          <Pressable
            key={mix.id}
            onPress={() => {
              if (mix.tracks.length > 0) {
                audioPlayer.playQueue(mix.tracks, 0);
              }
            }}
            style={styles.mixCard}
          >
            <View style={[styles.mixIcon, { backgroundColor: `${mix.accent}24` }]}>
              <Sparkles size={20} color={mix.accent} />
            </View>
            <Text style={styles.mixTitle}>{mix.title}</Text>
            <Text style={styles.mixSub}>{mix.subtitle}</Text>
            <View style={styles.mixPlayBadge}>
              <Play size={12} color={theme.colors.bg.base} fill={theme.colors.bg.base} />
            </View>
          </Pressable>
        ))}
      </ScrollView>

      {/* Continue Listening */}
      {continueTracks.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Continue Listening</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalRow}
          >
            {continueTracks.map((track, idx) => (
              <Pressable
                key={`cont-${track.key}-${idx}`}
                onPress={() => audioPlayer.playQueue(continueTracks, idx)}
                style={styles.continueCard}
              >
                {track.coverThumbUrl || track.coverUrl ? (
                  <Image
                    source={{ uri: track.coverThumbUrl ?? track.coverUrl ?? undefined }}
                    style={styles.continueCover}
                    contentFit="cover"
                  />
                ) : (
                  <View style={[styles.continueCover, styles.coverFallback]}>
                    <Music2 size={24} color={theme.colors.text.muted} />
                  </View>
                )}
                <Text numberOfLines={1} style={styles.continueTitle}>
                  {track.title}
                </Text>
                <Text numberOfLines={1} style={styles.continueArtist}>
                  {track.artist}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}

      {/* Albums & Playlists (Logged-in YT Music library or Regional mixes) */}
      {!offlineOnlyMode && ytmCollections.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { marginTop: 22 }]}>
            {ytmConnected
              ? "Your Albums & Playlists"
              : `Top Mixes (${userRegion})`}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalRow}
          >
            {ytmCollections.map((pl) => (
              <Pressable
                key={pl.playlist_id}
                onPress={() => openYtmCollection(pl.playlist_id)}
                style={styles.continueCard}
              >
                {pl.cover_url ? (
                  <Image
                    source={{ uri: pl.cover_url }}
                    style={styles.continueCover}
                    contentFit="cover"
                  />
                ) : (
                  <View style={[styles.continueCover, styles.coverFallback]}>
                    <Music2 size={24} color={theme.colors.text.muted} />
                  </View>
                )}
                <Text numberOfLines={1} style={styles.continueTitle}>
                  {pl.title}
                </Text>
                <Text numberOfLines={1} style={styles.continueArtist}>
                  {pl.subtitle || (ytmConnected ? "YouTube Music" : `${userRegion} Charts`)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}

      {/* Playlists */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>
          {isStandaloneYtm ? "My Playlists" : "Unified Playlists"}
        </Text>
        <Pressable
          onPress={() => setCreatingPlaylist((v) => !v)}
          style={styles.inlineBtn}
        >
          <ListPlus size={16} color={theme.colors.accent.default} />
          <Text style={styles.inlineBtnText}>New</Text>
        </Pressable>
      </View>

      {creatingPlaylist && (
        <View style={styles.createBox}>
          <TextInput
            value={newPlaylistName}
            onChangeText={setNewPlaylistName}
            placeholder="Playlist name..."
            placeholderTextColor={theme.colors.text.muted}
            style={styles.createInput}
          />
          <Pressable onPress={handleCreatePlaylist} style={styles.createSave}>
            <Text style={styles.createSaveText}>Create</Text>
          </Pressable>
        </View>
      )}

      {playlists.length === 0 ? (
        <View style={styles.emptyCard}>
          <Disc size={22} color={theme.colors.text.muted} />
          <Text style={styles.emptyText}>
            {isStandaloneYtm
              ? "Tap New or use a song's ⋮ menu to create your own playlists."
              : "Create unified playlists mixing local FLACs and YouTube Music tracks."}
          </Text>
        </View>
      ) : (
        playlists.map((pl) => (
          <Pressable
            key={pl.id}
            onPress={() => handleOpenPlaylist(pl)}
            style={styles.playlistRow}
          >
            <View style={styles.playlistThumb}>
              {pl.cover_urls[0] ? (
                <Image
                  source={{ uri: resolveCoverUrl(pl.cover_urls[0], profile?.url) ?? undefined }}
                  style={styles.playlistThumbImg}
                  contentFit="cover"
                />
              ) : (
                <Music2 size={18} color={theme.colors.text.muted} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.playlistName}>{pl.name}</Text>
              <Text style={styles.playlistMeta}>{pl.item_count} tracks</Text>
            </View>
            <Download size={16} color={theme.colors.text.muted} />
          </Pressable>
        ))
      )}

      {/* Recently Added / Recommended */}
      <Text style={[styles.sectionTitle, { marginTop: 22 }]}>
        {offlineOnlyMode
          ? "Downloaded Library"
          : isStandaloneYtm
            ? ytmConnected
              ? "Recommended for You"
              : `Top Songs in ${userRegion}`
            : "Recently Added to Server"}
      </Text>
      {initialLoading && !offlineOnlyMode && recentTracks.length === 0 && ytmTracks.length === 0 ? (
        <View style={{ paddingVertical: 28, alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={activeTheme.colors.accent.default} />
          <Text style={{ color: theme.colors.text.muted, fontSize: 12.5 }}>
            Loading music for {userRegion}...
          </Text>
        </View>
      ) : null}
      {(offlineOnlyMode
        ? downloadedTracks
        : recentTracks.length > 0
          ? recentTracks
          : ytmTracks
      ).map((track, idx, arr) => (
        <TrackRow
          key={track.key}
          track={track}
          isActive={currentTrack?.key === track.key}
          onPress={() => audioPlayer.playQueue(arr, idx)}
          onDownloadPress={() => offlineManager.downloadTrack(track)}
          onManagePress={() =>
            promptTrackManageActions(track, {
              onRemovedFromServer: (removed) =>
                setRecentTracks((prev) => prev.filter((t) => t.key !== removed.key)),
              onCoverUpdated: (updated) =>
                setRecentTracks((prev) =>
                  prev.map((t) => (t.key === updated.key ? updated : t))
                ),
            })
          }
        />
      ))}

      {!offlineOnlyMode && !isStandaloneYtm && recentTracks.length > 0 && ytmTracks.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { marginTop: 22 }]}>
            {ytmConnected ? "Recommended on YT Music" : `Top Songs in ${userRegion}`}
          </Text>
          {ytmTracks.slice(0, 12).map((track, idx, arr) => (
            <TrackRow
              key={`home-ytm-${track.key}`}
              track={track}
              isActive={currentTrack?.key === track.key}
              onPress={() => audioPlayer.playQueue(arr, idx)}
              onDownloadPress={() => offlineManager.downloadTrack(track)}
            />
          ))}
        </>
      )}
    </ScrollView>

      <YTMPlaylistModal
        visible={Boolean(activeYtmPlaylist) || ytmPlaylistLoading}
        playlist={activeYtmPlaylist}
        loading={ytmPlaylistLoading}
        onClose={() => setActiveYtmPlaylist(null)}
        onPlaylistUpdated={setActiveYtmPlaylist}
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
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  brandLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  greeting: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  subGreeting: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    marginTop: 2,
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
    marginTop: 14,
    marginBottom: 12,
  },
  horizontalRow: {
    gap: 12,
    paddingBottom: 6,
  },
  mixCard: {
    width: 162,
    padding: 14,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  mixIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  mixTitle: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
  },
  mixSub: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 3,
  },
  mixPlayBadge: {
    position: "absolute",
    right: 12,
    top: 14,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.colors.text.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  continueCard: {
    width: 128,
  },
  continueCover: {
    width: 128,
    height: 128,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
    marginBottom: 8,
  },
  coverFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  continueTitle: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  continueArtist: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    marginTop: 2,
  },
  inlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.glass.surface,
  },
  inlineBtnText: {
    color: theme.colors.accent.default,
    fontSize: 12,
    fontWeight: "700",
  },
  createBox: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  createInput: {
    flex: 1,
    backgroundColor: theme.colors.bg.elevated,
    borderRadius: theme.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.colors.text.primary,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  createSave: {
    backgroundColor: theme.colors.text.primary,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderRadius: theme.radius.md,
  },
  createSaveText: {
    color: theme.colors.bg.base,
    fontWeight: "700",
    fontSize: 13,
  },
  emptyCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 16,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
  },
  emptyText: {
    flex: 1,
    color: theme.colors.text.secondary,
    fontSize: 13,
  },
  playlistRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
    marginBottom: 8,
  },
  playlistThumb: {
    width: 46,
    height: 46,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.bg.subtle,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  playlistThumbImg: {
    width: 46,
    height: 46,
  },
  playlistName: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "600",
  },
  playlistMeta: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
});
