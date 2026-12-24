import { Text, View } from "@tarojs/components";

interface Props {
  active: boolean;
  onChange: (active: boolean) => void;
  classic: string;
  alternate: string;
  tip: string;
}

export default function TrainingVariant({ active, onChange, classic, alternate, tip }: Props) {
  return (
    <View className="training-box">
      <View className="training-choices">
        {[classic, alternate].map((label, index) => (
          <View
            key={label}
            className={`training-choice ${active === (index === 1) ? "training-chosen" : ""}`}
            onClick={() => onChange(index === 1)}
          >
            <Text className="training-option">{label}</Text>
          </View>
        ))}
      </View>
      {active && <Text className="training-rule">{tip}</Text>}
    </View>
  );
}
