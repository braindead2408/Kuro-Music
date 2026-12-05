import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Disc3, Home, Library, Search } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { theme } from "../theme/tokens";

export const GlassTabBar: React.FC<BottomTabBarProps> = ({
  state,
  descriptors,
  navigation,
}) => {
  const insets = useSafeAreaInsets();

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 12) }]}
    >
      <BlurView intensity={45} tint="dark" style={styles.blurPill}>
        <View style={styles.glassOverlay}>
          {state.routes.map((route, index) => {
            const isFocused = state.index === index;
            const { options } = descriptors[route.key] ?? {};
            const label =
              typeof options?.tabBarLabel === "string"
                ? options.tabBarLabel
                : options?.title ?? route.name;

            const onPress = () => {
              const event = navigation.emit({
                type: "tabPress",
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                navigation.navigate(route.name);
              }
            };

            const color = isFocused
              ? theme.colors.text.primary
              : theme.colors.text.muted;

            const Icon =
              route.name === "Home"
                ? Home
                : route.name === "YTMusic"
                ? Disc3
                : route.name === "Search"
                ? Search
                : Library;

            return (
              <Pressable
                key={route.key}
                onPress={onPress}
                style={[styles.tabItem, isFocused && styles.tabItemActive]}
              >
                <Icon size={20} color={color} strokeWidth={isFocused ? 2.4 : 1.9} />
                <Text style={[styles.label, { color }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </BlurView>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 0,
  },
  blurPill: {
    borderRadius: theme.radius.xl,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: theme.colors.glass.border,
  },
  glassOverlay: {
    flexDirection: "row",
    backgroundColor: theme.colors.glass.surface,
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    borderRadius: theme.radius.lg,
    gap: 3,
  },
  tabItemActive: {
    backgroundColor: theme.colors.glass.surfaceStrong,
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
  },
});
