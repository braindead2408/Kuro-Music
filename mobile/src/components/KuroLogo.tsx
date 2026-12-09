import React from "react";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

interface KuroLogoProps {
  size?: number;
}

/**
 * Vector Kuro-Music brand mark matching the OLED launcher icon and Web console logo.
 */
export const KuroLogo: React.FC<KuroLogoProps> = ({ size = 44 }) => {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Defs>
        <RadialGradient id="kuroBgGlow" cx="35%" cy="28%" r="75%">
          <Stop offset="0%" stopColor="#221944" />
          <Stop offset="55%" stopColor="#0E0D14" />
          <Stop offset="100%" stopColor="#09090B" />
        </RadialGradient>
        <LinearGradient id="kuroGrad" x1="25%" y1="15%" x2="80%" y2="85%">
          <Stop offset="0%" stopColor="#C4B5FD" />
          <Stop offset="48%" stopColor="#8B5CF6" />
          <Stop offset="100%" stopColor="#38BDF8" />
        </LinearGradient>
        <LinearGradient id="kuroRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#8B5CF6" stopOpacity={0.6} />
          <Stop offset="100%" stopColor="#38BDF8" stopOpacity={0.25} />
        </LinearGradient>
      </Defs>

      <Rect width="1024" height="1024" rx="224" fill="url(#kuroBgGlow)" />
      <Circle
        cx="512"
        cy="512"
        r="368"
        fill="none"
        stroke="url(#kuroRingGrad)"
        strokeWidth="16"
      />
      <Circle
        cx="512"
        cy="512"
        r="312"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.07}
        strokeWidth="6"
      />
      <Rect x="308" y="292" width="76" height="440" rx="38" fill="url(#kuroGrad)" />
      <Path
        d="M 664 304 C 680 288 708 292 718 312 C 728 332 722 354 704 370 L 502 512 L 704 654 C 722 670 728 692 718 712 C 708 732 680 736 664 720 L 424 548 C 402 532 402 492 424 476 Z"
        fill="url(#kuroGrad)"
      />
      <Circle cx="596" cy="512" r="18" fill="#09090B" stroke="#38BDF8" strokeWidth="8" />
      <Rect
        x="646"
        y="472"
        width="22"
        height="80"
        rx="11"
        fill="#38BDF8"
        fillOpacity={0.9}
      />
      <Rect
        x="686"
        y="490"
        width="22"
        height="44"
        rx="11"
        fill="#C4B5FD"
        fillOpacity={0.75}
      />
    </Svg>
  );
};
