import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { CheckCircle2, Plus, Server, Trash2, Wifi } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { kuroApi, normalizeServerUrl, resolveServerEndpoint } from "../api/client";
import { KuroLogo } from "../components/KuroLogo";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import type { HealthStatusDTO, ServerProfile } from "../types/music";

interface ConnectScreenProps {
  onDone?: () => void;
}

export const ConnectScreen: React.FC<ConnectScreenProps> = ({ onDone }) => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const profiles = useAppStore((s) => s.profiles);
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const upsertProfile = useAppStore((s) => s.upsertProfile);
  const setActiveProfile = useAppStore((s) => s.setActiveProfile);
  const removeProfile = useAppStore((s) => s.removeProfile);

  const [serverName, setServerName] = useState("Home Server");
  const [serverUrl, setServerUrl] = useState("https://kuro-music.brainsniper2408.workers.dev");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");

  const [testing, setTesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [health, setHealth] = useState<HealthStatusDTO | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const handleTestConnection = async () => {
    setTesting(true);
    setHealthError(null);
    setHealth(null);
    try {
      const resolved = await resolveServerEndpoint(serverUrl);
      const res = await kuroApi.checkHealth(resolved.url);
      setHealth(res);
      if (res.setup_required) {
        setMode("register");
      }
    } catch (err) {
      const axiosErr = err as { response?: { data?: { error?: string; detail?: string } }; message?: string };
      setHealthError(
        axiosErr?.response?.data?.error ??
          axiosErr?.response?.data?.detail ??
          (err instanceof Error ? err.message : "Could not reach server. Check URL and firewall.")
      );
    } finally {
      setTesting(false);
    }
  };

  const handleAuthenticate = async () => {
    const rawClean = normalizeServerUrl(serverUrl);
    if (!rawClean || !username.trim() || !password) {
      Alert.alert("Missing Fields", "Enter server URL, username, and password.");
      return;
    }

    setSubmitting(true);
    try {
      const resolved = await resolveServerEndpoint(rawClean);
      const tokens =
        mode === "login"
          ? await kuroApi.login(resolved.url, username.trim(), password)
          : await kuroApi.register(resolved.url, username.trim(), password, inviteCode);

      const profileKey = resolved.discoveryUrl ?? resolved.url;
      const profile: ServerProfile = {
        id: `${profileKey}::${tokens.user.id}`,
        name: serverName.trim() || profileKey.replace(/^https?:\/\//, ""),
        url: resolved.url,
        discoveryUrl: resolved.discoveryUrl,
        username: tokens.user.username,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        user: tokens.user,
        lastConnectedAt: new Date().toISOString(),
      };
      upsertProfile(profile);
      onDone?.();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg =
        axiosErr?.response?.data?.detail ??
        (axiosErr?.response
          ? "Authentication failed. Check credentials or invite code."
          : axiosErr?.message || "Could not reach server. Check URL and connection.");
      Alert.alert("Connection Failed", msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: activeTheme.colors.bg.base }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 36 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brandRow}>
          <KuroLogo size={54} />
          <View>
            <Text style={styles.brandTitle}>Kuro Music</Text>
            <Text style={styles.brandSub}>Self-hosted hi-res & YT Music streaming</Text>
          </View>
        </View>

        {profiles.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Saved Server Profiles</Text>
            {profiles.map((p) => {
              const isActive = p.id === activeProfileId;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setActiveProfile(p.id);
                    onDone?.();
                  }}
                  style={[styles.profileCard, isActive && styles.profileCardActive]}
                >
                  <Server size={18} color={theme.colors.accent.default} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.profileName}>{p.name}</Text>
                    <Text numberOfLines={1} style={styles.profileUrl}>
                      {p.username} @ {p.url}
                    </Text>
                  </View>
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      removeProfile(p.id);
                    }}
                    hitSlop={10}
                  >
                    <Trash2 size={17} color={theme.colors.text.muted} />
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Connect to Server</Text>

          <Text style={styles.label}>Profile Label</Text>
          <TextInput
            value={serverName}
            onChangeText={setServerName}
            placeholder="Home NAS / Tailscale"
            placeholderTextColor={theme.colors.text.muted}
            style={styles.input}
          />

          <Text style={styles.label}>Server URL (HTTPS domain or Tailscale IP)</Text>
          <View style={styles.urlRow}>
            <TextInput
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="https://music.yourdomain.com"
              placeholderTextColor={theme.colors.text.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
            />
            <Pressable
              onPress={handleTestConnection}
              disabled={testing}
              style={styles.testBtn}
            >
              {testing ? (
                <ActivityIndicator size="small" color={theme.colors.text.primary} />
              ) : (
                <>
                  <Wifi size={15} color={theme.colors.text.primary} />
                  <Text style={styles.testBtnText}>Test</Text>
                </>
              )}
            </Pressable>
          </View>

          {health && (
            <View style={styles.healthOk}>
              <CheckCircle2 size={16} color={theme.colors.accent.success} />
              <Text style={styles.healthOkText}>
                Online • v{health.version} • {health.library_track_count} tracks
                {health.setup_required ? " • First-run admin setup" : ""}
              </Text>
            </View>
          )}

          {healthError && <Text style={styles.healthErr}>{healthError}</Text>}

          <View style={styles.modeTabs}>
            <Pressable
              onPress={() => setMode("login")}
              style={[styles.modeTab, mode === "login" && styles.modeTabActive]}
            >
              <Text style={styles.modeTabText}>Sign In</Text>
            </Pressable>
            <Pressable
              onPress={() => setMode("register")}
              style={[styles.modeTab, mode === "register" && styles.modeTabActive]}
            >
              <Text style={styles.modeTabText}>
                {health?.setup_required ? "Admin Setup" : "Register"}
              </Text>
            </Pressable>
          </View>

          <Text style={styles.label}>Username</Text>
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="username"
            placeholderTextColor={theme.colors.text.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor={theme.colors.text.muted}
            secureTextEntry
            style={styles.input}
          />

          {mode === "register" && !health?.setup_required && !health?.registration_open && (
            <>
              <Text style={styles.label}>Invite Code (if closed registration)</Text>
              <TextInput
                value={inviteCode}
                onChangeText={setInviteCode}
                placeholder="KURO-XXXX"
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="characters"
                style={styles.input}
              />
            </>
          )}

          <Pressable
            onPress={handleAuthenticate}
            disabled={submitting}
            style={styles.primaryBtn}
          >
            {submitting ? (
              <ActivityIndicator color={theme.colors.bg.base} />
            ) : (
              <>
                <Plus size={18} color={theme.colors.bg.base} />
                <Text style={styles.primaryBtnText}>
                  {mode === "login" ? "Connect & Sign In" : "Create Account & Connect"}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.bg.base,
  },
  content: {
    paddingHorizontal: 20,
    gap: 20,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  brandTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h1,
  },
  brandSub: {
    color: theme.colors.text.secondary,
    fontSize: 13,
    marginTop: 2,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    color: theme.colors.text.secondary,
    ...theme.typography.caption,
    textTransform: "uppercase",
    letterSpacing: 0.7,
  },
  profileCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.bg.elevated,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  profileCardActive: {
    borderColor: theme.colors.accent.default,
  },
  profileName: {
    color: theme.colors.text.primary,
    fontWeight: "600",
    fontSize: 15,
  },
  profileUrl: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    marginTop: 2,
  },
  card: {
    backgroundColor: theme.colors.bg.elevated,
    borderRadius: theme.radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.colors.glass.borderSubtle,
  },
  cardTitle: {
    color: theme.colors.text.primary,
    ...theme.typography.h2,
    marginBottom: 14,
  },
  label: {
    color: theme.colors.text.secondary,
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 6,
  },
  input: {
    backgroundColor: theme.colors.bg.base,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
    color: theme.colors.text.primary,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    marginBottom: 14,
  },
  urlRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  testBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.glass.surfaceStrong,
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  testBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  healthOk: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: theme.radius.sm,
    backgroundColor: "rgba(34, 197, 94, 0.12)",
    marginBottom: 12,
  },
  healthOkText: {
    color: theme.colors.accent.success,
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
  },
  healthErr: {
    color: theme.colors.accent.danger,
    fontSize: 12,
    marginBottom: 12,
  },
  modeTabs: {
    flexDirection: "row",
    backgroundColor: theme.colors.bg.base,
    borderRadius: theme.radius.md,
    padding: 4,
    marginBottom: 14,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: theme.radius.sm,
  },
  modeTabActive: {
    backgroundColor: theme.colors.bg.elevatedHover,
  },
  modeTabText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: theme.colors.text.primary,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    marginTop: 6,
  },
  primaryBtnText: {
    color: theme.colors.bg.base,
    fontSize: 15,
    fontWeight: "700",
  },
});
