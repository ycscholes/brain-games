import { Text, View } from "@tarojs/components";
import { TrainingStart } from "../../../components/TrainingSurface";
import type { TrainingDifficulty } from "../../../utils/trainingStorage";

export interface PatternStartPanelProps {
  best: number;
  rewardDifficulty: TrainingDifficulty;
  isGauntletPreset: boolean;
  sessionLength: number;
  hintsPerSession: number;
  onDifficultyChange: (difficulty: TrainingDifficulty) => void;
  onStart: () => void;
}

export default function PatternStartPanel({
  best,
  rewardDifficulty,
  isGauntletPreset,
  sessionLength,
  hintsPerSession,
  onDifficultyChange,
  onStart,
}: PatternStartPanelProps) {
  return (
    <TrainingStart
      gameId="pattern-completion"
      subtitle="先观察作答，再揭示隐藏规律"
      best={best}
      onStart={onStart}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">
          1. 每局共 {sessionLength} 个规律案件，包含序列和矩阵推理。
        </Text>
        <Text className="training-rule">
          2. 同时观察形状、颜色、数量、大小和位置，选择缺口答案。
        </Text>
        <Text className="training-rule">3. 答错时会揭示正确答案、完整规律和关键干扰项。</Text>
        <Text className="training-rule">
          4. 每局有 {hintsPerSession} 次线索，只提示观察方向，不直接给答案。
        </Text>
        <Text className="training-rule">
          5. 分数来自答对、连击和快速识破；使用线索会少拿 1 分。
        </Text>
      </View>

      <View className="training-box">
        <Text className="training-heading">本局设定</Text>
        <View className="training-choices training-three">
          <View className="training-choice">
            <Text className="training-option">{sessionLength}</Text>
            <Text className="training-caption">案件数量</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">4</Text>
            <Text className="training-caption">规律类型</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">{hintsPerSession}</Text>
            <Text className="training-caption">可用线索</Text>
          </View>
        </View>
      </View>

      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            <View
              className={`training-choice ${rewardDifficulty === "normal" ? "training-chosen" : ""}`}
              onClick={() => onDifficultyChange("normal")}
            >
              <Text className="training-option">普通</Text>
              <Text className="training-caption">双线索推理 · 1.0x</Text>
            </View>
            <View
              className={`training-choice ${rewardDifficulty === "hard" ? "training-chosen" : ""}`}
              onClick={() => onDifficultyChange("hard")}
            >
              <Text className="training-option">困难</Text>
              <Text className="training-caption">多规则强干扰 · 1.5x</Text>
            </View>
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
