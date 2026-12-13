import React, { useEffect } from "react";
import { StyleSheet, Text } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { CheckCircle2 } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppStore } from "../store/useAppStore";
import { theme, useTheme } from "../theme/tokens";

export const ToastBanner: React.FC = () => {
  const insets = useSafeAreaInsets();
  const activeTheme = useTheme();
  const toastMessage = useAppStore((s) => s.toastMessage);
  const showToast = useAppStore((s) => s.showToast);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => showToast(null), 2200);
    return () => clearTimeout(timer);
  }, [toastMessage, showToast]);

  if (!toastMessage) return null;

  return (
    <Animated.View
      entering={FadeInUp.duration(180)}
      exiting={FadeOutUp.duration(180)}
      pointerEvents="none"
      style={[
        styles.toast,
        {
          top: insets.top + 10,
          backgroundColor: activeTheme.colors.bg.elevated,
          borderColor: activeTheme.colors.glass.border,
        },
      ]}
    >
      <CheckCircle2 size={16} color={activeTheme.colors.accent.success} />
      <Text numberOfLines={1} style={styles.text}>
        {toastMessage}
      </Text>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  toast: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    zIndex: 120,
    elevation: 30,
    maxWidth: "88%",
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  text: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "600",
  },
});
