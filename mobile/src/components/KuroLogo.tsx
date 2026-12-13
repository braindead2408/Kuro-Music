import React from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

const LOGO_EMBLEM = require("../../assets/logo-emblem.png");
const LOGO_LOCKUP = require("../../assets/logo-lockup.png");

interface KuroLogoProps {
  size?: number;
  variant?: "emblem" | "lockup";
}

/**
 * Kuro Music brand mark rendered from the official emblem/lockup asset.
 */
export const KuroLogo: React.FC<KuroLogoProps> = ({
  size = 44,
  variant = "emblem",
}) => {
  const radius = Math.round(size * 0.24);
  return (
    <View
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: radius,
        },
      ]}
    >
      <Image
        source={variant === "lockup" ? LOGO_LOCKUP : LOGO_EMBLEM}
        style={{ width: size, height: size, borderRadius: radius }}
        contentFit="contain"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  frame: {
    backgroundColor: "#09090B",
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.28)",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
});
