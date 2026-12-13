import React from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { theme, useTheme } from "../theme/tokens";

export const GITHUB_PROFILE_URL = "https://github.com/braindead2408";
export const PAYPAL_ME_URL = "https://paypal.me/Tnagepatil";

const GitHubIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 18,
  color = "#FAFAFA",
}) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <Path d="M12 0.297C5.37 0.297 0 5.67 0 12.297c0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </Svg>
);

const PayPalIcon: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24">
    <Path
      fill="#0070BA"
      d="M7.076 21.337H2.47a.641.641 0 0 1-.633-.74L4.944.901C5.026.382 5.474 0 5.998 0h7.46c2.57 0 4.578.543 5.69 1.81 1.01 1.15 1.304 2.42 1.012 4.287-.023.143-.047.288-.077.437-.983 5.05-4.349 6.797-8.647 6.797h-2.19c-.524 0-.968.382-1.05.9l-1.12 7.106z"
    />
    <Path
      fill="#003087"
      d="M20.082 6.534c-.02.126-.044.254-.07.386-.906 4.65-4.006 6.261-7.967 6.261h-2.017c-.483 0-.892.352-.968.829l-1.031 6.544-.292 1.852a.505.505 0 0 0 .499.584h3.505c.422 0 .782-.308.848-.725l.035-.181.671-4.259.043-.235a.857.857 0 0 1 .847-.724h.534c3.457 0 6.163-1.404 6.954-5.468.33-1.696.159-3.112-.714-4.107a3.413 3.413 0 0 0-.877-.757z"
    />
  </Svg>
);

export const DeveloperSupportLinks: React.FC<{ compact?: boolean }> = ({
  compact = false,
}) => {
  const activeTheme = useTheme();

  return (
    <View style={styles.wrap}>
      <Text style={styles.creditText}>Created with ❤️ by Tanmay N</Text>

      <View style={[styles.linkRow, compact && { flexDirection: "column" }]}>
        <Pressable
          onPress={() => Linking.openURL(GITHUB_PROFILE_URL).catch(() => {})}
          style={[
            styles.linkBtn,
            {
              backgroundColor: activeTheme.colors.glass.surface,
              borderColor: activeTheme.colors.glass.border,
            },
          ]}
        >
          <GitHubIcon size={18} color={theme.colors.text.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.linkTitle}>GitHub</Text>
            <Text numberOfLines={1} style={styles.linkSub}>
              github.com/braindead2408
            </Text>
          </View>
        </Pressable>

        <Pressable
          onPress={() => Linking.openURL(PAYPAL_ME_URL).catch(() => {})}
          style={[
            styles.linkBtn,
            {
              backgroundColor: "rgba(0, 112, 186, 0.14)",
              borderColor: "rgba(0, 112, 186, 0.4)",
            },
          ]}
        >
          <PayPalIcon size={18} />
          <View style={{ flex: 1 }}>
            <Text style={styles.linkTitle}>PayPal Support</Text>
            <Text numberOfLines={1} style={styles.linkSub}>
              paypal.me/Tnagepatil
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
  },
  creditText: {
    color: theme.colors.text.primary,
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
  linkRow: {
    flexDirection: "row",
    gap: 10,
  },
  linkBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: theme.radius.md,
    borderWidth: 1,
  },
  linkTitle: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  linkSub: {
    color: theme.colors.text.secondary,
    fontSize: 11.5,
    marginTop: 1,
  },
});
