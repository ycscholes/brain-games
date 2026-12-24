import { View, Text } from "@tarojs/components";
import { TrainingStart } from "../../../components/TrainingSurface";
import {
  getTrainingDifficultyLabel,
  type TrainingDifficulty,
} from "../../../utils/trainingStorage";
import {
  HEAD_COUNT_SPEED_LABELS,
  type HeadCountDifficulty,
  type HeadCountSpeedDifficulty,
} from "../../head-count/gameLogic";

export type FarmCountMode = "speed" | "yard";

export interface FarmCountStartPanelProps {
  mode: FarmCountMode;
  difficulty: TrainingDifficulty;
  yardDifficulty: HeadCountDifficulty;
  speedDifficulty: HeadCountSpeedDifficulty;
  best: number;
  isGauntletPreset: boolean;
  onModeChange: (mode: FarmCountMode) => void;
  onDifficultyChange: (difficulty: TrainingDifficulty) => void;
  onYardDifficultyChange: (difficulty: HeadCountDifficulty) => void;
  onSpeedDifficultyChange: (difficulty: HeadCountSpeedDifficulty) => void;
  variant: number;
  changeVariant: (active: number) => void;
  onStart: () => void;
}

export default function FarmCountStartPanel({
  mode,
  difficulty,
  yardDifficulty,
  speedDifficulty,
  best,
  isGauntletPreset,
  onModeChange,
  onDifficultyChange,
  onYardDifficultyChange,
  onSpeedDifficultyChange,
  variant,
  changeVariant,
  onStart,
}: FarmCountStartPanelProps) {
  const renderSpeedDifficultyCard = (nextDifficulty: TrainingDifficulty, copy: string) => (
    <View
      className={`training-choice ${difficulty === nextDifficulty ? "training-chosen" : ""}`}
      onClick={() => onDifficultyChange(nextDifficulty)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(nextDifficulty)}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  const renderYardDifficultyCard = (nextDifficulty: HeadCountDifficulty, copy: string) => (
    <View
      className={`training-choice ${yardDifficulty === nextDifficulty ? "training-chosen" : ""}`}
      onClick={() => onYardDifficultyChange(nextDifficulty)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(nextDifficulty)}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  const renderSpeedCard = (nextSpeedDifficulty: HeadCountSpeedDifficulty, copy: string) => (
    <View
      className={`training-choice ${speedDifficulty === nextSpeedDifficulty ? "training-chosen" : ""}`}
      onClick={() => onSpeedDifficultyChange(nextSpeedDifficulty)}
    >
      <Text className="training-option">{HEAD_COUNT_SPEED_LABELS[nextSpeedDifficulty]}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="bird-count"
      subtitle="观察宠物，完成速数或进出清点"
      best={best}
      onStart={onStart}
    >
      {!isGauntletPreset && mode === "yard" && (
        <View className="training-box">
          <View className="training-choices training-three">
            {["最后数量", "峰值清点", "只数小猫"].map((label, i) => (
              <View
                key={label}
                className={"training-choice " + (variant === i ? "training-chosen" : "")}
                onClick={() => changeVariant(i)}
              >
                <Text className="training-option">{label}</Text>
              </View>
            ))}
          </View>
          <Text className="training-rule">
            {
              [
                "算出最后留在围栏里的数量。",
                "初始数量也算，记住最多同时在场的数量。",
                "开始时全是猫。小狗进出不用算，只记最后的小猫数量。",
              ][variant]
            }
          </Text>
        </View>
      )}
      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">游戏模式</Text>
          <View className="training-choices">
            <View
              className={`training-choice ${mode === "speed" ? "training-chosen" : ""}`}
              onClick={() => onModeChange("speed")}
            >
              <Text className="training-option">宠物速数</Text>
              <Text className="training-caption">快速滚过一群宠物，只数指定宠物。</Text>
            </View>
            <View
              className={`training-choice ${mode === "yard" ? "training-chosen" : ""}`}
              onClick={() => onModeChange("yard")}
            >
              <Text className="training-option">农场进出</Text>
              <Text className="training-caption">观察宠物进出围栏，追踪数量变化。</Text>
            </View>
          </View>
        </View>
      )}

      {!isGauntletPreset && (
        <>
          <View className="training-box">
            <Text className="training-heading">游戏规则</Text>
            {mode === "yard" ? (
              <>
                <Text className="training-rule">1. 每局 8 题，先记住围栏里的初始宠物数。</Text>
                <Text className="training-rule">2. 宠物进出时不再显示总数，需要在心里清点。</Text>
                <Text className="training-rule">
                  3. 事件结束后选出
                  {variant === 2
                    ? "最后的小猫数量"
                    : variant === 1
                      ? "最多同时在场的数量"
                      : "最后剩余的数量"}
                  。
                </Text>
              </>
            ) : (
              <>
                <Text className="training-rule">1. 每局 8 题，先看本题要数哪种宠物。</Text>
                <Text className="training-rule">2. 宠物经过农场时，只统计目标宠物。</Text>
                <Text className="training-rule">3. 速度会逐题提升，快速正确和连击有额外分。</Text>
              </>
            )}
          </View>

          <View className="training-box">
            <Text className="training-heading">{mode === "yard" ? "事件难度" : "难度"}</Text>
            <View className="training-choices">
              {mode === "yard" ? (
                <>
                  {renderYardDifficultyCard("normal", "3-4 段事件 · 节奏清晰")}
                  {renderYardDifficultyCard("hard", "4-6 段事件 · 数量变化更大")}
                </>
              ) : (
                <>
                  {renderSpeedDifficultyCard("normal", "8-15 只宠物")}
                  {renderSpeedDifficultyCard("hard", "14-21 只宠物")}
                </>
              )}
            </View>
          </View>
        </>
      )}

      {!isGauntletPreset && mode === "yard" ? (
        <View className="training-box">
          <Text className="training-heading">出入速度</Text>
          <View className="training-choices training-three">
            {renderSpeedCard("slow", "舒缓进出")}
            {renderSpeedCard("standard", "标准节奏")}
            {renderSpeedCard("fast", "快速切换")}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
