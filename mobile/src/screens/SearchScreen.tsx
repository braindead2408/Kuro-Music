import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { Search, X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { TrackRow } from "../components/TrackRow";
import { audioPlayer } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import { telemetry } from "../services/telemetry";
import { promptTrackManageActions } from "../services/trackActions";
import { getActiveProfile, useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import type { SearchFilter, UnifiedTrack } from "../types/music";

const ALL_FILTERS: { key: SearchFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "local", label: "Server" },
  { key: "ytm", label: "YT Music" },
  { key: "downloaded", label: "Downloaded" },
];

const FILTERS = isStandaloneYtm
  ? ALL_FILTERS.filter((f) => f.key !== "local")
  : ALL_FILTERS;

export const SearchScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const currentTrack = useAppStore((s) => s.currentTrack);
  const downloads = useAppStore((s) => s.downloads);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>(offlineOnlyMode ? "downloaded" : "all");
  const [serverResults, setServerResults] = useState<UnifiedTrack[]>([]);
  const [ytmResults, setYtmResults] = useState<UnifiedTrack[]>([]);
  const [loading, setLoading] = useState(false);

  // Debounced unified search across Server Library + YT Music
  useEffect(() => {
    const q = query.trim();
    if (!q || filter === "downloaded" || offlineOnlyMode) {
      if (!q) {
        setServerResults([]);
        setYtmResults([]);
      }
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const wantServer = !isStandaloneYtm && (filter === "all" || filter === "local");
        const wantYtm = filter === "all" || filter === "ytm";

        const [srv, ytm] = await Promise.all([
          wantServer ? kuroApi.getLibraryTracks({ q, limit: 25 }).catch(() => []) : Promise.resolve([]),
          wantYtm ? kuroApi.searchYTM(q, 20).catch(() => []) : Promise.resolve([]),
        ]);

        if (!cancelled) {
          setServerResults(srv);
          setYtmResults(ytm);
          telemetry.track({ type: "search", query: q });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, filter, offlineOnlyMode]);

  const downloadedList = useMemo(() => {
    const profileId = getActiveProfile()?.id;
    const all = Object.values(downloads)
      .filter((d) => !d.accountId || !profileId || d.accountId === profileId)
      .map((d) => d.track);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  }, [downloads, query]);

  const combinedResults = useMemo<UnifiedTrack[]>(() => {
    if (filter === "downloaded") return downloadedList;
    if (filter === "local") return serverResults;
    if (filter === "ytm") return ytmResults;

    // Interleave / combine Server matches first, then YT Music
    const seen = new Set<string>();
    const merged: UnifiedTrack[] = [];
    for (const item of [...serverResults, ...ytmResults]) {
      if (!seen.has(item.key)) {
        seen.add(item.key);
        merged.push(item);
      }
    }
    return merged;
  }, [filter, downloadedList, serverResults, ytmResults]);

  return (
    <View style={[styles.root, { paddingTop: insets.top + 14, backgroundColor: activeTheme.colors.bg.base }]}>
      <Text style={styles.title}>Search</Text>

      <View style={styles.searchBar}>
        <Search size={18} color={theme.colors.text.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Songs, artists, albums, YT Music..."
          placeholderTextColor={theme.colors.text.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        {query.length > 0 && (
          <Pressable onPress={() => setQuery("")} hitSlop={10}>
            <X size={18} color={theme.colors.text.muted} />
          </Pressable>
        )}
      </View>

      <View style={styles.chipsWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {FILTERS.map((chip) => {
            const active = filter === chip.key;
            return (
              <Pressable
                key={chip.key}
                onPress={() => setFilter(chip.key)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {loading && (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={theme.colors.accent.default} />
          <Text style={styles.loadingText}>Searching server & YouTube Music...</Text>
        </View>
      )}

      <View style={{ flex: 1 }}>
        <FlashList
          data={combinedResults}
          estimatedItemSize={68}
          keyExtractor={(item) => item.key}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 175 }}
          renderItem={({ item, index }) => (
            <TrackRow
              track={item}
              isActive={currentTrack?.key === item.key}
              onPress={() => audioPlayer.playQueue(combinedResults, index)}
              onDownloadPress={() => offlineManager.downloadTrack(item)}
              onManagePress={() =>
                promptTrackManageActions(item, {
                  onRemovedFromServer: (removed) =>
                    setServerResults((prev) => prev.filter((t) => t.key !== removed.key)),
                  onCoverUpdated: (updated) =>
                    setServerResults((prev) =>
                      prev.map((t) => (t.key === updated.key ? updated : t))
                    ),
                })
              }
            />
          )}
          ListEmptyComponent={
            !loading ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>
                  {filter === "downloaded"
                    ? "No downloaded tracks yet"
                    : query.trim()
                    ? "No matching tracks found"
                    : "Search your lossless library & YouTube Music"}
                </Text>
              </View>
            ) : null
          }
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
    paddingHorizontal: 18,
    marginBottom: 14,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  input: {
    flex: 1,
    color: theme.colors.text.primary,
    fontSize: 15,
    padding: 0,
  },
  chipsWrap: {
    marginVertical: 12,
  },
  chipsRow: {
    paddingHorizontal: 18,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  chipActive: {
    backgroundColor: theme.colors.text.primary,
    borderColor: theme.colors.text.primary,
  },
  chipText: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    fontWeight: "600",
  },
  chipTextActive: {
    color: theme.colors.bg.base,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 18,
    marginBottom: 8,
  },
  loadingText: {
    color: theme.colors.text.secondary,
    fontSize: 12,
  },
  empty: {
    paddingTop: 64,
    paddingHorizontal: 32,
    alignItems: "center",
  },
  emptyTitle: {
    color: theme.colors.text.muted,
    textAlign: "center",
    fontSize: 14,
  },
});
