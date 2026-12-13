import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Disc3, Download, LogIn, Mic2, Sparkles } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KuroLogo } from "../components/KuroLogo";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import { YTMAuthWebViewModal } from "./YTMAuthWebViewModal";

export const YTMWelcomeScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const setYtmOnboardingDismissed = useAppStore((s) => s.setYtmOnboardingDismissed);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  return (
    <View style={[styles.root, { backgroundColor: activeTheme.colors.bg.base }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 36, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={styles.hero}>
          <KuroLogo size={108} variant="lockup" />
          <Text style={styles.title}>Kuro Music</Text>
          <Text style={styles.subtitle}>
            Minimalist YouTube Music streaming with HD artwork, synced lyrics, and offline playback.
          </Text>
        </View>

        <View
          style={[
            styles.featureCard,
            {
              backgroundColor: activeTheme.colors.bg.elevated,
              borderColor: activeTheme.colors.glass.borderSubtle,
            },
          ]}
        >
          <View style={styles.featureRow}>
            <View style={[styles.iconBox, { backgroundColor: "rgba(239, 68, 68, 0.14)" }]}>
              <Disc3 size={20} color="#EF4444" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.featureTitle}>1-Click Google Sync</Text>
              <Text style={styles.featureDesc}>
                Load your Liked Music, personal mixes, and private playlists automatically.
              </Text>
            </View>
          </View>

          <View style={styles.featureRow}>
            <View
              style={[
                styles.iconBox,
                { backgroundColor: `${activeTheme.colors.accent.default}22` },
              ]}
            >
              <Mic2 size={20} color={activeTheme.colors.accent.default} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.featureTitle}>Synced Lyrics &amp; Themes</Text>
              <Text style={styles.featureDesc}>
                Time-synced LRCLIB lyrics, dynamic album glow, and OLED visual themes.
              </Text>
            </View>
          </View>

          <View style={styles.featureRow}>
            <View style={[styles.iconBox, { backgroundColor: "rgba(34, 197, 94, 0.14)" }]}>
              <Download size={20} color={theme.colors.accent.success} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.featureTitle}>Offline Downloads</Text>
              <Text style={styles.featureDesc}>
                Save tracks and full YouTube Music playlists directly to your phone.
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.ctaGroup}>
          <Pressable
            onPress={() => setAuthModalOpen(true)}
            style={[
              styles.primaryBtn,
              { backgroundColor: activeTheme.colors.accent.default },
            ]}
          >
            <LogIn size={18} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Continue with Google</Text>
          </Pressable>

          <Pressable
            onPress={() => setYtmOnboardingDismissed(true)}
            style={[
              styles.secondaryBtn,
              { borderColor: activeTheme.colors.glass.border },
            ]}
          >
            <Sparkles size={16} color={theme.colors.text.secondary} />
            <Text style={styles.secondaryBtnText}>Skip for Now • Browse as Guest</Text>
          </Pressable>

          <Text style={styles.footnote}>
            You can connect or disconnect your Google account anytime in YT Music or Settings.
          </Text>
        </View>
      </ScrollView>

      <YTMAuthWebViewModal
        visible={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onConnected={() => setYtmOnboardingDismissed(true)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: "space-between",
    paddingHorizontal: 22,
    gap: 28,
  },
  hero: {
    alignItems: "center",
    gap: 12,
    marginTop: 12,
  },
  title: {
    color: theme.colors.text.primary,
    fontSize: 28,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  subtitle: {
    color: theme.colors.text.secondary,
    fontSize: 14.5,
    lineHeight: 21,
    textAlign: "center",
    maxWidth: 320,
  },
  featureCard: {
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    padding: 18,
    gap: 18,
  },
  featureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  featureTitle: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 2,
  },
  featureDesc: {
    color: theme.colors.text.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  ctaGroup: {
    gap: 12,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 15,
    borderRadius: theme.radius.lg,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 15.5,
    fontWeight: "700",
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  secondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 14,
    fontWeight: "600",
  },
  footnote: {
    color: theme.colors.text.muted,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 17,
    marginTop: 4,
  },
});
