import { View } from "@tarojs/components";
import "./FlipLightsIcon.scss";

export default function FlipLightsIcon() {
  return (
    <View className="flip-lights-icon" aria-hidden="true">
      {Array.from({ length: 9 }, (_, cell) => (
        <View key={cell} className="flip-lights-icon-dot" />
      ))}
    </View>
  );
}
