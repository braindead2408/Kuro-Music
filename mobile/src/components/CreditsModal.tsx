import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";
import { DeveloperSupportLinks } from "./DeveloperSupportLinks";
import { KuroLogo } from "./KuroLogo";

export const CreditsModal: React.FC = () => {
  const activeTheme = useTheme();
  const creditsPopupShown = useAppStore((s) => s.creditsPopupShown);
  const setCreditsPopupShown = useAppStore((s) => s.setCreditsPopupShown);

  if (creditsPopupShown) return null;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => setCreditsPopupShown(true)}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: activeTheme.colors.bg.elevated,
              borderColor: activeTheme.colors.glass.border,
            },
          ]}
        >
          <View style={styles.logoWrap}>
            <KuroLogo size={108} variant="lockup" />
          </View>

          <Text style={styles.subtitle}>
            Welcome to Kuro Music. Enjoy ad-free streaming, HD artwork, synced lyrics, and offline playback.
          </Text>

          <DeveloperSupportLinks compact />

          <Pressable
            onPress={() => setCreditsPopupShown(true)}
            style={[
              styles.closeBtn,
              { backgroundColor: activeTheme.colors.accent.default },
            ]}
          >
            <Text style={styles.closeBtnText}>Start Listening</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    padding: 22,
    gap: 16,
  },
  logoWrap: {
    alignItems: "center",
  },
  subtitle: {
    color: theme.colors.text.secondary,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: "center",
  },
  closeBtn: {
    paddingVertical: 13,
    borderRadius: theme.radius.lg,
    alignItems: "center",
    marginTop: 4,
  },
  closeBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "700",
  },
});
