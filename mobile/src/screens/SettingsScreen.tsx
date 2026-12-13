import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import {
  Activity,
  CloudDownload,
  Disc3,
  HardDrive,
  Minus,
  Palette,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  Wifi,
  X,
} from "lucide-react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi } from "../api/client";
import { isStandaloneYtm } from "../config/variant";
import { syncHardwareEq } from "../services/audioPlayer";
import { offlineManager } from "../services/offlineManager";
import {
  checkAndFetchOtaUpdate,
  getOtaMetadata,
  reloadWithUpdate,
} from "../services/otaUpdates";
import {
  getActiveProfile,
  useAppStore,
  type EqPresetId,
  type YTMAudioQuality,
} from "../store/useAppStore";
import { formatBytes, THEME_LIST, theme, useTheme } from "../theme/tokens";
import type { HealthStatusDTO, QualityPreset } from "../types/music";
import { YTMAuthWebViewModal } from "./YTMAuthWebViewModal";

const QUALITY_OPTIONS: { value: QualityPreset; label: string }[] = [
  { value: "original", label: "Original" },
  { value: "medium", label: "192 kbps" },
  { value: "low", label: "96 kbps" },
];

const YTM_QUALITY_OPTIONS: { value: YTMAudioQuality; label: string }[] = [
  { value: "auto", label: "Auto (Opus)" },
  { value: "high", label: "Max Bitrate" },
  { value: "saver", label: "Data Saver" },
];

const CACHE_LIMIT_OPTIONS = [
  { value: 250, label: "250 MB" },
  { value: 500, label: "500 MB" },
  { value: 1024, label: "1 GB" },
];

const EQ_BAND_LABELS = ["60Hz", "230Hz", "910Hz", "3.6k", "14k"];
const EQ_PRESETS: {
  id: EqPresetId;
  label: string;
  bands: number[];
  bass: number;
  loudness: number;
}[] = [
  { id: "flat", label: "Flat", bands: [0, 0, 0, 0, 0], bass: 0, loudness: 0 },
  { id: "bass", label: "Bass+", bands: [6, 4, 0, 1, 2], bass: 650, loudness: 250 },
  { id: "studio", label: "Studio", bands: [3, 1, 0, 3, 5], bass: 250, loudness: 350 },
  { id: "vocal", label: "Vocal", bands: [-2, 1, 5, 4, 2], bass: 0, loudness: 300 },
  { id: "midnight", label: "Late Night", bands: [4, 2, -1, 2, 4], bass: 400, loudness: 400 },
];

interface SettingsScreenProps {
  onOpenConnect: () => void;
  onOpenJam?: () => void;
  onClose?: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onOpenConnect,
  onOpenJam,
  onClose,
}) => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const wifiQuality = useAppStore((s) => s.wifiQuality);
  const cellularQuality = useAppStore((s) => s.cellularQuality);
  const offlineOnlyMode = useAppStore((s) => s.offlineOnlyMode);
  const ytmAudioQuality = useAppStore((s) => s.ytmAudioQuality);
  const sponsorBlockEnabled = useAppStore((s) => s.sponsorBlockEnabled);
  const autoRadioEnabled = useAppStore((s) => s.autoRadioEnabled);
  const volumeNormalizationEnabled = useAppStore((s) => s.volumeNormalizationEnabled);
  const autoCacheEnabled = useAppStore((s) => s.autoCacheEnabled);
  const autoCacheLimitMb = useAppStore((s) => s.autoCacheLimitMb);
  const eqEnabled = useAppStore((s) => s.eqEnabled);
  const eqPreset = useAppStore((s) => s.eqPreset);
  const eqBands = useAppStore((s) => s.eqBands);
  const bassBoostStrength = useAppStore((s) => s.bassBoostStrength);
  const loudnessGainMb = useAppStore((s) => s.loudnessGainMb);
  const crossfadeEnabled = useAppStore((s) => s.crossfadeEnabled);
  const crossfadeSeconds = useAppStore((s) => s.crossfadeSeconds);
  const themeId = useAppStore((s) => s.themeId);
  const dynamicAlbumGlow = useAppStore((s) => s.dynamicAlbumGlow);
  const ytmConnected = useAppStore((s) => s.ytmConnected);
  const ytmAccountLabel = useAppStore((s) => s.ytmAccountLabel);
  const analyticsEnabled = useAppStore((s) => s.analyticsEnabled);
  const downloads = useAppStore((s) => s.downloads);

  const setWifiQuality = useAppStore((s) => s.setWifiQuality);
  const setCellularQuality = useAppStore((s) => s.setCellularQuality);
  const setOfflineOnlyMode = useAppStore((s) => s.setOfflineOnlyMode);
  const setYtmAudioQuality = useAppStore((s) => s.setYtmAudioQuality);
  const setSponsorBlockEnabled = useAppStore((s) => s.setSponsorBlockEnabled);
  const setAutoRadioEnabled = useAppStore((s) => s.setAutoRadioEnabled);
  const setVolumeNormalizationEnabled = useAppStore((s) => s.setVolumeNormalizationEnabled);
  const setAutoCacheEnabled = useAppStore((s) => s.setAutoCacheEnabled);
  const setAutoCacheLimitMb = useAppStore((s) => s.setAutoCacheLimitMb);
  const setEqEnabled = useAppStore((s) => s.setEqEnabled);
  const setEqPreset = useAppStore((s) => s.setEqPreset);
  const setEqBand = useAppStore((s) => s.setEqBand);
  const setBassBoostStrength = useAppStore((s) => s.setBassBoostStrength);
  const setLoudnessGainMb = useAppStore((s) => s.setLoudnessGainMb);
  const setCrossfade = useAppStore((s) => s.setCrossfade);
  const setThemeId = useAppStore((s) => s.setThemeId);
  const setDynamicAlbumGlow = useAppStore((s) => s.setDynamicAlbumGlow);
  const setYtmAuthState = useAppStore((s) => s.setYtmAuthState);
  const setAnalyticsEnabled = useAppStore((s) => s.setAnalyticsEnabled);

  const [ytmWebViewOpen, setYtmWebViewOpen] = useState(false);

  const profile = getActiveProfile();
  const downloadedItems = Object.values(downloads).filter(
    (item) => !item.accountId || !profile?.id || item.accountId === profile.id
  );
  const cacheBytes = downloadedItems.reduce((sum, item) => sum + item.bytes, 0);

  const [health, setHealth] = useState<HealthStatusDTO | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [checkingOta, setCheckingOta] = useState(false);
  const [otaStatusMsg, setOtaStatusMsg] = useState<string | null>(null);
  const otaMeta = getOtaMetadata();

  const loadDiagnostics = useCallback(async () => {
    if (isStandaloneYtm || !profile || offlineOnlyMode) return;
    setDiagLoading(true);
    try {
      const res = await kuroApi.getHealthAuthenticated();
      setHealth(res);
    } catch {
      setHealth(null);
    } finally {
      setDiagLoading(false);
    }
  }, [profile, offlineOnlyMode]);

  useEffect(() => {
    loadDiagnostics();
  }, [loadDiagnostics]);

  const handleClearCache = () => {
    Alert.alert(
      "Clear Offline Cache",
      `Remove all ${downloadedItems.length} downloaded tracks (${formatBytes(cacheBytes)})?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear All",
          style: "destructive",
          onPress: () => offlineManager.clearAll(),
        },
      ]
    );
  };

  const handleRescan = async () => {
    setScanning(true);
    try {
      const res = await kuroApi.triggerLibraryScan();
      Alert.alert(
        "Scan Complete",
        `Scanned ${res.scanned} files • Indexed ${res.indexed} • Removed ${res.removed}`
      );
      loadDiagnostics();
    } catch {
      Alert.alert("Scan Failed", "Only admin users can trigger a manual rescan.");
    } finally {
      setScanning(false);
    }
  };

  const renderQualitySelector = (
    title: string,
    selected: QualityPreset,
    onSelect: (q: QualityPreset) => void
  ) => (
    <View style={styles.qualityBlock}>
      <Text style={styles.subLabel}>{title}</Text>
      <View style={styles.segmentRow}>
        {QUALITY_OPTIONS.map((opt) => {
          const active = selected === opt.value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => onSelect(opt.value)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top + 10, backgroundColor: activeTheme.colors.bg.base }]}>
      <View style={styles.topBar}>
        <Text style={styles.title}>Settings</Text>
        {onClose && (
          <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
            <X size={20} color={theme.colors.text.primary} />
          </Pressable>
        )}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { flexGrow: 1, paddingBottom: Math.max(insets.bottom + 72, 88) },
        ]}
        showsVerticalScrollIndicator
        keyboardShouldPersistTaps="handled"
        bounces
      >

      {/* Appearance & Themes */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: activeTheme.colors.bg.elevated,
            borderColor: activeTheme.colors.glass.borderSubtle,
          },
        ]}
      >
        <View style={styles.cardHeader}>
          <Palette size={18} color={activeTheme.colors.accent.default} />
          <Text style={styles.cardTitle}>Appearance &amp; Theme</Text>
        </View>
        <View style={styles.themeGrid}>
          {THEME_LIST.map((preset) => {
            const selected = preset.id === themeId;
            return (
              <Pressable
                key={preset.id}
                onPress={() => setThemeId(preset.id)}
                style={[
                  styles.themeTile,
                  {
                    backgroundColor: preset.colors.bg.base,
                    borderColor: selected
                      ? preset.colors.accent.default
                      : activeTheme.colors.glass.borderSubtle,
                  },
                ]}
              >
                <View style={styles.themeSwatchRow}>
                  <View
                    style={[
                      styles.themeSwatchDot,
                      { backgroundColor: preset.colors.accent.default },
                    ]}
                  />
                  <View
                    style={[
                      styles.themeSwatchDot,
                      { backgroundColor: preset.colors.bg.elevated },
                    ]}
                  />
                </View>
                <Text style={styles.themeName}>{preset.name}</Text>
                <Text numberOfLines={1} style={styles.themeSub}>
                  {preset.subtitle}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={[styles.switchRow, { marginTop: 14, marginBottom: 0 }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Dynamic Album Glow</Text>
            <Text style={styles.rowSecondary}>
              Tint Now Playing &amp; mini player from active track artwork
            </Text>
          </View>
          <Switch
            value={dynamicAlbumGlow}
            onValueChange={setDynamicAlbumGlow}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>
      </View>

      {/* Connect YouTube Music Account */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Disc3 size={18} color="#EF4444" />
          <Text style={styles.cardTitle}>YouTube Music Sync</Text>
        </View>
        <Text style={styles.rowPrimary}>
          {ytmConnected
            ? ytmAccountLabel ?? "Connected Google Account"
            : "Not Connected"}
        </Text>
        <Text style={styles.rowSecondary}>
          {ytmConnected
            ? "Syncs Liked Songs, private playlists, and 1-tap likes."
            : "1-click Google sign-in to sync private playlists & Liked Music."}
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            onPress={() => setYtmWebViewOpen(true)}
            style={[styles.secondaryBtn, { flex: 1 }]}
          >
            <Text style={styles.secondaryBtnText}>
              {ytmConnected ? "Reconnect Google" : "Connect YouTube Music"}
            </Text>
          </Pressable>
          {ytmConnected && (
            <Pressable
              onPress={async () => {
                await kuroApi.disconnectYtmAuth().catch(() => {});
                setYtmAuthState(false, null);
              }}
              style={[styles.secondaryBtn, { paddingHorizontal: 14 }]}
            >
              <Text style={[styles.secondaryBtnText, { color: theme.colors.accent.danger }]}>
                Disconnect
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Jam Session Launcher */}
      {onOpenJam && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Radio size={18} color={theme.colors.accent.success} />
            <Text style={styles.cardTitle}>Jam Session</Text>
          </View>
          <Text style={styles.rowSecondary}>
            Start or join a real-time WebSocket listen-together queue with friends.
          </Text>
          <Pressable onPress={onOpenJam} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>Open Jam Room</Text>
          </Pressable>
        </View>
      )}

      {/* Active Server Profile */}
      {!isStandaloneYtm && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Server size={18} color={theme.colors.accent.default} />
            <Text style={styles.cardTitle}>Server Connection</Text>
          </View>
          <Text style={styles.rowPrimary}>{profile?.name ?? "Not connected"}</Text>
          <Text style={styles.rowSecondary}>
            {profile ? `${profile.username} • ${profile.url}` : "Tap below to connect"}
          </Text>
          <Pressable onPress={onOpenConnect} style={styles.secondaryBtn}>
            <Text style={styles.secondaryBtnText}>Manage Server Profiles</Text>
          </Pressable>
        </View>
      )}

      {/* Gapless Playback & Crossfade */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Sliders size={18} color={theme.colors.accent.default} />
          <Text style={styles.cardTitle}>Gapless &amp; Crossfade</Text>
        </View>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Smooth Crossfade</Text>
            <Text style={styles.rowSecondary}>
              Gapless transitions with {crossfadeSeconds}s volume overlap
            </Text>
          </View>
          <Switch
            value={crossfadeEnabled}
            onValueChange={(val) => setCrossfade(val, crossfadeSeconds)}
            trackColor={{ false: "#27272A", true: theme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>
        {crossfadeEnabled && (
          <View style={styles.stepperRow}>
            <Text style={styles.subLabel}>Duration (1–12s)</Text>
            <View style={styles.stepperControls}>
              <Pressable
                onPress={() => setCrossfade(true, crossfadeSeconds - 1)}
                style={styles.stepBtn}
              >
                <Minus size={14} color={theme.colors.text.primary} />
              </Pressable>
              <Text style={styles.stepValue}>{crossfadeSeconds}s</Text>
              <Pressable
                onPress={() => setCrossfade(true, crossfadeSeconds + 1)}
                style={styles.stepBtn}
              >
                <Plus size={14} color={theme.colors.text.primary} />
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {/* Streaming Quality */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Wifi size={18} color={theme.colors.accent.secondary} />
          <Text style={styles.cardTitle}>Streaming Quality</Text>
        </View>
        <View style={styles.qualityBlock}>
          <Text style={styles.subLabel}>YouTube Music Audio Format</Text>
          <View style={styles.segmentRow}>
            {YTM_QUALITY_OPTIONS.map((opt) => {
              const active = ytmAudioQuality === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => setYtmAudioQuality(opt.value)}
                  style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                >
                  <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        {!isStandaloneYtm && renderQualitySelector("Server on Wi-Fi", wifiQuality, setWifiQuality)}
        {!isStandaloneYtm && renderQualitySelector("Server on Cellular", cellularQuality, setCellularQuality)}
      </View>

      {/* Smart Playback (Auto-Radio, SponsorBlock, Loudness Normalization) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Radio size={18} color={activeTheme.colors.accent.default} />
          <Text style={styles.cardTitle}>Smart Playback</Text>
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Auto-Radio Queue</Text>
            <Text style={styles.rowSecondary}>
              Automatically queue matching Up Next songs when a track finishes
            </Text>
          </View>
          <Switch
            value={autoRadioEnabled}
            onValueChange={setAutoRadioEnabled}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>SponsorBlock Intro/Skit Skip</Text>
            <Text style={styles.rowSecondary}>
              Auto-skip non-music intros and talking skits on music videos
            </Text>
          </View>
          <Switch
            value={sponsorBlockEnabled}
            onValueChange={setSponsorBlockEnabled}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>

        <View style={[styles.switchRow, { marginBottom: 0 }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Loudness Normalization</Text>
            <Text style={styles.rowSecondary}>
              Balance volume across tracks using YouTube loudness metadata
            </Text>
          </View>
          <Switch
            value={volumeNormalizationEnabled}
            onValueChange={setVolumeNormalizationEnabled}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>
      </View>

      {/* Hardware Equalizer & Audio DSP */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Sliders size={18} color={theme.colors.accent.success} />
          <Text style={styles.cardTitle}>Equalizer &amp; Audio DSP</Text>
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Enable Audio Effects</Text>
            <Text style={styles.rowSecondary}>
              5-band hardware EQ, Bass Boost &amp; studio clarity gain
            </Text>
          </View>
          <Switch
            value={eqEnabled}
            onValueChange={(val) => {
              setEqEnabled(val);
              setTimeout(() => syncHardwareEq().catch(() => {}), 0);
            }}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>

        <View style={[styles.segmentRow, { marginBottom: 12, flexWrap: "wrap" }]}>
          {EQ_PRESETS.map((p) => {
            const active = eqPreset === p.id;
            return (
              <Pressable
                key={p.id}
                onPress={() => {
                  setEqPreset(p.id, p.bands, p.bass, p.loudness);
                  setTimeout(() => syncHardwareEq().catch(() => {}), 0);
                }}
                style={[styles.segmentBtn, active && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {p.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {EQ_BAND_LABELS.map((label, idx) => {
          const val = eqBands[idx] ?? 0;
          return (
            <View key={label} style={styles.stepperRow}>
              <Text style={styles.subLabel}>{label}</Text>
              <View style={styles.stepperControls}>
                <Pressable
                  onPress={() => {
                    setEqBand(idx, val - 1);
                    setTimeout(() => syncHardwareEq().catch(() => {}), 0);
                  }}
                  style={styles.stepBtn}
                >
                  <Minus size={14} color={theme.colors.text.primary} />
                </Pressable>
                <Text style={styles.stepValue}>
                  {val > 0 ? `+${val}` : `${val}`} dB
                </Text>
                <Pressable
                  onPress={() => {
                    setEqBand(idx, val + 1);
                    setTimeout(() => syncHardwareEq().catch(() => {}), 0);
                  }}
                  style={styles.stepBtn}
                >
                  <Plus size={14} color={theme.colors.text.primary} />
                </Pressable>
              </View>
            </View>
          );
        })}

        <View style={styles.stepperRow}>
          <Text style={styles.subLabel}>Bass Boost</Text>
          <View style={styles.stepperControls}>
            <Pressable
              onPress={() => {
                setBassBoostStrength(bassBoostStrength - 100);
                setTimeout(() => syncHardwareEq().catch(() => {}), 0);
              }}
              style={styles.stepBtn}
            >
              <Minus size={14} color={theme.colors.text.primary} />
            </Pressable>
            <Text style={styles.stepValue}>{Math.round(bassBoostStrength / 10)}%</Text>
            <Pressable
              onPress={() => {
                setBassBoostStrength(bassBoostStrength + 100);
                setTimeout(() => syncHardwareEq().catch(() => {}), 0);
              }}
              style={styles.stepBtn}
            >
              <Plus size={14} color={theme.colors.text.primary} />
            </Pressable>
          </View>
        </View>

        <View style={styles.stepperRow}>
          <Text style={styles.subLabel}>Studio Clarity Boost</Text>
          <View style={styles.stepperControls}>
            <Pressable
              onPress={() => {
                setLoudnessGainMb(loudnessGainMb - 150);
                setTimeout(() => syncHardwareEq().catch(() => {}), 0);
              }}
              style={styles.stepBtn}
            >
              <Minus size={14} color={theme.colors.text.primary} />
            </Pressable>
            <Text style={styles.stepValue}>+{(loudnessGainMb / 100).toFixed(1)} dB</Text>
            <Pressable
              onPress={() => {
                setLoudnessGainMb(loudnessGainMb + 150);
                setTimeout(() => syncHardwareEq().catch(() => {}), 0);
              }}
              style={styles.stepBtn}
            >
              <Plus size={14} color={theme.colors.text.primary} />
            </Pressable>
          </View>
        </View>
      </View>

      {/* Offline Mode & Phone Cache Manager */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <HardDrive size={18} color={theme.colors.accent.success} />
          <Text style={styles.cardTitle}>Offline & Cache Manager</Text>
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Offline Airplane Mode</Text>
            <Text style={styles.rowSecondary}>Play only locally cached device files</Text>
          </View>
          <Switch
            value={offlineOnlyMode}
            onValueChange={setOfflineOnlyMode}
            trackColor={{ false: "#27272A", true: theme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowPrimary}>Auto-Cache Played Songs</Text>
            <Text style={styles.rowSecondary}>
              Cache tracks in background for subway/offline zero-buffer replay
            </Text>
          </View>
          <Switch
            value={autoCacheEnabled}
            onValueChange={setAutoCacheEnabled}
            trackColor={{ false: "#27272A", true: activeTheme.colors.accent.default }}
            thumbColor="#FAFAFA"
          />
        </View>

        {autoCacheEnabled && (
          <View style={styles.qualityBlock}>
            <Text style={styles.subLabel}>Auto-Cache Storage Limit</Text>
            <View style={styles.segmentRow}>
              {CACHE_LIMIT_OPTIONS.map((opt) => {
                const active = autoCacheLimitMb === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setAutoCacheLimitMb(opt.value)}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <View style={styles.cacheSummary}>
          <Text style={styles.rowPrimary}>
            {downloadedItems.length} tracks cached ({formatBytes(cacheBytes)})
          </Text>
          {downloadedItems.length > 0 && (
            <Pressable onPress={handleClearCache} style={styles.clearBtn}>
              <Trash2 size={15} color={theme.colors.accent.danger} />
              <Text style={styles.clearBtnText}>Clear</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Server Diagnostics */}
      {!isStandaloneYtm && (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Activity size={18} color={theme.colors.accent.warning} />
          <Text style={styles.cardTitle}>Server Diagnostics</Text>
          <Pressable onPress={loadDiagnostics} style={{ marginLeft: "auto" }} hitSlop={10}>
            {diagLoading ? (
              <ActivityIndicator size="small" color={theme.colors.text.secondary} />
            ) : (
              <RefreshCw size={16} color={theme.colors.text.secondary} />
            )}
          </Pressable>
        </View>

        {health ? (
          <View style={styles.diagGrid}>
            <View style={styles.diagRow}>
              <Text style={styles.diagKey}>Version</Text>
              <Text style={styles.diagVal}>v{health.version}</Text>
            </View>
            <View style={styles.diagRow}>
              <Text style={styles.diagKey}>Indexed Tracks</Text>
              <Text style={styles.diagVal}>{health.library_track_count}</Text>
            </View>
            <View style={styles.diagRow}>
              <Text style={styles.diagKey}>Free Disk Space</Text>
              <Text style={styles.diagVal}>
                {formatBytes(health.disk_free_bytes)} / {formatBytes(health.disk_total_bytes)}
              </Text>
            </View>
            <View style={styles.diagRow}>
              <Text style={styles.diagKey}>yt-dlp</Text>
              <Text style={styles.diagVal}>
                {health.yt_dlp_available ? health.yt_dlp_version ?? "Ready" : "Missing"}
              </Text>
            </View>
            <View style={styles.diagRow}>
              <Text style={styles.diagKey}>ffmpeg</Text>
              <Text style={styles.diagVal}>
                {health.ffmpeg_available ? "Available" : "Missing"}
              </Text>
            </View>

            {profile?.user.role === "admin" && (
              <>
                <Pressable
                  onPress={handleRescan}
                  disabled={scanning}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {scanning ? "Scanning Library..." : "Trigger Library Rescan"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={async () => {
                    try {
                      const res = await kuroApi.refreshAllHdCovers();
                      Alert.alert(
                        "HD Covers Updated",
                        `Checked ${res.checked} tracks • Upgraded ${res.updated} to HD.`
                      );
                    } catch {
                      Alert.alert("Upgrade Failed", "Could not fetch HD covers.");
                    }
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>Upgrade Covers to HD</Text>
                </Pressable>
              </>
            )}
          </View>
        ) : (
          <Text style={styles.rowSecondary}>
            {offlineOnlyMode
              ? "Diagnostics unavailable in Offline Mode."
              : "Tap refresh to fetch live server diagnostics."}
          </Text>
        )}
      </View>
      )}

      {/* App Updates (OTA) */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <CloudDownload size={18} color={activeTheme.colors.accent.secondary} />
          <Text style={styles.cardTitle}>App Updates (OTA)</Text>
        </View>
        <View style={styles.diagGrid}>
          <View style={styles.diagRow}>
            <Text style={styles.diagKey}>Channel</Text>
            <Text style={styles.diagVal}>{otaMeta.channel}</Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagKey}>Runtime Version</Text>
            <Text style={styles.diagVal}>{otaMeta.runtimeVersion}</Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={styles.diagKey}>Bundle</Text>
            <Text style={styles.diagVal}>
              {otaMeta.updateId ? otaMeta.updateId.slice(0, 12) : "Embedded"}
            </Text>
          </View>
        </View>
        {otaStatusMsg && (
          <Text style={[styles.rowSecondary, { marginTop: 8 }]}>{otaStatusMsg}</Text>
        )}
        <Pressable
          onPress={async () => {
            setCheckingOta(true);
            const res = await checkAndFetchOtaUpdate(false);
            setOtaStatusMsg(res.message);
            setCheckingOta(false);
            if (res.status === "downloaded") {
              Alert.alert("Update Ready", "Restart Kuro Music to apply the new OTA bundle?", [
                { text: "Later", style: "cancel" },
                { text: "Restart Now", onPress: () => reloadWithUpdate().catch(() => {}) },
              ]);
            }
          }}
          disabled={checkingOta}
          style={styles.secondaryBtn}
        >
          {checkingOta ? (
            <ActivityIndicator size="small" color={theme.colors.text.primary} />
          ) : (
            <Text style={styles.secondaryBtnText}>Check for OTA Update</Text>
          )}
        </Pressable>
      </View>

      {/* Privacy & Telemetry */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Activity size={18} color={activeTheme.colors.accent.secondary} />
          <Text style={styles.cardTitle}>Privacy &amp; Telemetry</Text>
        </View>
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.rowPrimary}>Anonymous Usage Heartbeat</Text>
            <Text style={styles.rowSecondary}>
              Sends anonymous playback quality, stream latency &amp; active session telemetry (zero personal info).
            </Text>
          </View>
          <Switch
            value={analyticsEnabled}
            onValueChange={setAnalyticsEnabled}
            trackColor={{ false: theme.colors.bg.subtle, true: activeTheme.colors.accent.default }}
            thumbColor={theme.colors.text.primary}
          />
        </View>
      </View>

      {/* Disclaimer & Legal Notice */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: activeTheme.colors.bg.elevated,
            borderColor: activeTheme.colors.glass.borderSubtle,
          },
        ]}
      >
        <View style={styles.cardHeader}>
          <ShieldCheck size={18} color={theme.colors.text.secondary} />
          <Text style={styles.cardTitle}>Disclaimer &amp; Legal Notice</Text>
        </View>
        <Text style={styles.rowSecondary}>
          Kuro-Music is an open-source, non-commercial music player built for personal use.
        </Text>
        <Text style={[styles.rowSecondary, { marginTop: 8, lineHeight: 18 }]}>
          • No Hosted Media: Kuro-Music does not host, upload, or distribute any audio files.
          {"\n"}• User Responsibility: All self-hosted libraries and third-party public endpoints accessed through the app are initiated solely by the user, who is responsible for complying with local copyright laws and platform Terms of Service.
          {"\n"}• Trademarks: Product names and brands (including YouTube Music and Spotify) belong to their respective owners. Kuro-Music is not affiliated with or endorsed by Google LLC or Spotify AB.
        </Text>
      </View>

      </ScrollView>

      <YTMAuthWebViewModal
        visible={ytmWebViewOpen}
        onClose={() => setYtmWebViewOpen(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 4,
  },
  title: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.colors.bg.elevated,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glass.borderSubtle,
  },
  stepperControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: theme.colors.glass.surfaceStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  stepValue: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "700",
    minWidth: 28,
    textAlign: "center",
  },
  card: {
    backgroundColor: theme.colors.bg.elevated,
    borderRadius: theme.radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
    marginBottom: 14,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  cardTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h3,
  },
  rowPrimary: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "600",
  },
  rowSecondary: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
  secondaryBtn: {
    marginTop: 12,
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.glass.surface,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    alignItems: "center",
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  qualityBlock: {
    marginBottom: 12,
  },
  subLabel: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginBottom: 6,
  },
  segmentRow: {
    flexDirection: "row",
    backgroundColor: theme.colors.bg.base,
    borderRadius: theme.radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: theme.radius.sm,
    alignItems: "center",
  },
  segmentBtnActive: {
    backgroundColor: theme.colors.glass.surfaceStrong,
  },
  segmentText: {
    color: theme.colors.text.muted,
    fontSize: 12,
    fontWeight: "600",
  },
  segmentTextActive: {
    color: theme.colors.text.primary,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 14,
  },
  cacheSummary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.glass.borderSubtle,
  },
  clearBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radius.sm,
    backgroundColor: "rgba(239, 68, 68, 0.14)",
  },
  clearBtnText: {
    color: theme.colors.accent.danger,
    fontSize: 12,
    fontWeight: "700",
  },
  diagGrid: {
    gap: 8,
  },
  diagRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  diagKey: {
    color: theme.colors.text.secondary,
    fontSize: 13,
  },
  diagVal: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  themeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  themeTile: {
    width: "48%",
    borderRadius: theme.radius.md,
    padding: 12,
    borderWidth: 1.5,
  },
  themeSwatchRow: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 8,
  },
  themeSwatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  themeName: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  themeSub: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    marginTop: 2,
  },
});
