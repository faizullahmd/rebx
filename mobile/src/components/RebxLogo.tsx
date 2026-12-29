import { Image, type ImageStyle, type StyleProp } from "react-native";

const LOGO_SOURCE = require("../../assets/logo.png");
// public/logo.png natural aspect ratio is roughly 5.15 : 1
const ASPECT_RATIO = 5.15;

export default function RebxLogo({
  height = 28,
  style,
}: {
  height?: number;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <Image
      source={LOGO_SOURCE}
      style={[{ width: Math.round(height * ASPECT_RATIO), height }, style]}
      resizeMode="contain"
      accessibilityLabel="REBX"
    />
  );
}
