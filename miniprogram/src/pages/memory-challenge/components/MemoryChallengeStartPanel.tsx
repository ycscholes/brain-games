import { Text, View } from "@tarojs/components";
import TrainingVariant from "../../../components/TrainingVariant";
import { TrainingStart } from "../../../components/TrainingSurface";
import type { MemoryChallengeMode, MemoryChallengeN } from "../gameLogic";

export interface MemoryChallengeModeConfig {
  label: string;
  icon: string;
  description: string;
}

export interface MemoryChallengeNConfig {
  label: string;
  color: string;
  description: string;
}

export interface MemoryChallengeStartPanelProps {
  memoryN: MemoryChallengeN;
  mode: MemoryChallengeMode;
  highScore: number;
  isGauntletPreset: boolean;
  isLoadingPets: boolean;
  answerTimeSeconds: number;
  modeConfig: Record<MemoryChallengeMode, MemoryChallengeModeConfig>;
  memoryConfig: Record<MemoryChallengeN, MemoryChallengeNConfig>;
  getRoundPoints: (mode: MemoryChallengeMode, memoryN: MemoryChallengeN) => number;
  onModeChange: (mode: MemoryChallengeMode) => void;
  onMemoryNChange: (memoryN: MemoryChallengeN) => void;
  lures: boolean;
  changeVariant: (active: boolean) => void;
  onStart: () => void;
}

export default function MemoryChallengeStartPanel({
  memoryN,
  mode,
  highScore,
  isGauntletPreset,
  isLoadingPets,
  answerTimeSeconds,
  modeConfig,
  memoryConfig,
  getRoundPoints,
  onModeChange,
  onMemoryNChange,
  lures,
  changeVariant,
  onStart,
}: MemoryChallengeStartPanelProps) {
  const example = {
    shape: ["圆形", "三角", "方形", "星形", "菱形", "心形"],
    pet: ["猫", "狗", "兔", "熊", "鸟", "鱼"],
    calculation: ["2+3", "6−2", "1+6", "5−3", "4+4", "3+3"],
  }[mode];
  return (
    <TrainingStart
      gameId="memory-challenge"
      subtitle="记住前面的内容，按指定间隔回忆"
      best={highScore}
      disabled={isLoadingPets}
      onStart={onStart}
    >
      {!isGauntletPreset && (
        <TrainingVariant
          active={lures}
          onChange={changeVariant}
          classic="经典回忆"
          alternate="相邻干扰"
          tip="选项会混入刚出现过的内容。记住先后顺序，别只凭熟悉感。"
        />
      )}
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">
          1. 先记住 {memoryN} 题。看到第 {memoryN + 1} 题时，选出第 1 题的内容或答案。
        </Text>
        <Text className="training-rule">
          例如 {example.slice(0, memoryN + 1).join(" → ")}，看到{example[memoryN]}选
          {mode === "calculation" ? "5" : example[0]}。 再看到{example[memoryN + 1]}选
          {mode === "calculation" ? "4" : example[1]}。
        </Text>
        <Text className="training-rule">2. 下一轮回忆第 2 题，始终往前数 {memoryN} 题。</Text>
        <Text className="training-rule">
          3. 每题 {answerTimeSeconds} 秒，答错或超时结束。积分按模式封顶。
        </Text>
      </View>
      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">游戏模式</Text>
          <View className="training-choices training-three">
            {(Object.keys(modeConfig) as MemoryChallengeMode[]).map((itemMode) => {
              const config = modeConfig[itemMode];
              return (
                <View
                  key={itemMode}
                  className={`training-choice ${mode === itemMode ? "training-chosen" : ""}`}
                  onClick={() => onModeChange(itemMode)}
                >
                  <Text className="training-option">{config.icon}</Text>
                  <Text className="training-option">{config.label}</Text>
                  <Text className="training-caption">{config.description}</Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">记忆数量</Text>
          <View className="training-choices">
            {([1, 2, 3, 4] as MemoryChallengeN[]).map((n) => {
              const config = memoryConfig[n];
              return (
                <View
                  key={n}
                  className={`training-choice ${memoryN === n ? "training-chosen" : ""}`}
                  onClick={() => onMemoryNChange(n)}
                >
                  <Text className="training-option">{config.label}</Text>
                  <Text className="training-caption">
                    {mode === "calculation"
                      ? `计算 ${getRoundPoints(mode, n)} 分/题`
                      : config.description}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
