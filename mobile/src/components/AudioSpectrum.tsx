import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

interface AudioSpectrumProps {
  isPlaying: boolean;
  accentColor: string;
  barCount?: number;
}

const SpectrumBar: React.FC<{
  index: number;
  isPlaying: boolean;
  accentColor: string;
}> = ({ index, isPlaying, accentColor }) => {
  const height = useSharedValue(4);

  useEffect(() => {
    if (!isPlaying) {
      height.value = withTiming(4, { duration: 280 });
      return;
    }

    // Harmonic amplitude profile peaking in mid-frequencies for realistic spectrum feel
    const centerBias = 1 - Math.abs(index - 11.5) / 14;
    const peak = Math.max(8, Math.round(10 + centerBias * 20 + ((index * 7) % 10)));
    const duration = 260 + ((index * 53) % 240);

    height.value = withDelay(
      (index * 35) % 220,
      withRepeat(
        withSequence(
          withTiming(peak, { duration, easing: Easing.inOut(Easing.ease) }),
          withTiming(5 + (index % 4), { duration: duration + 60, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        true
      )
    );
  }, [isPlaying, index, height]);

  const animStyle = useAnimatedStyle(() => ({
    height: height.value,
  }));

  return (
    <Animated.View
      style={[
        styles.bar,
        animStyle,
        {
          backgroundColor: accentColor,
          opacity: isPlaying ? 0.85 : 0.3,
        },
      ]}
    />
  );
};

export const AudioSpectrum: React.FC<AudioSpectrumProps> = ({
  isPlaying,
  accentColor,
  barCount = 24,
}) => {
  return (
    <View style={styles.container}>
      {Array.from({ length: barCount }).map((_, idx) => (
        <SpectrumBar
          key={idx}
          index={idx}
          isPlaying={isPlaying}
          accentColor={accentColor}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
    height: 36,
    gap: 3,
    marginBottom: 10,
  },
  bar: {
    width: 3,
    borderRadius: 2,
  },
});
