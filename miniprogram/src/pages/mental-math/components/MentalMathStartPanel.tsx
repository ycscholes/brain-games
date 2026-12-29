import { Text, View } from "@tarojs/components";
import CoachPanel from "../CoachPanel";
import TrainingVariant from "../../../components/TrainingVariant";
import { TrainingStart } from "../../../components/TrainingSurface";
import type { TrainingDifficulty } from "../../../utils/trainingStorage";
import {
  CUSTOM_MATH_STAGE_ID,
  CUSTOM_OPERATION_OPTIONS,
  CUSTOM_RANGE_OPTIONS,
  type CustomMathConfig,
  type CustomMathOperation,
  type CustomMathRangeId,
  type MathStage,
  type MathStageId,
} from "../mathStages";

import "../start.scss";

export type MentalMathGameMode = "timed" | "death";

export interface MentalMathStartPanelProps {
  highScore: number;
  isGauntletPreset: boolean;
  gameMode: MentalMathGameMode;
  selectedStageId: MathStageId;
  customConfig: CustomMathConfig;
  customProfileSummary: string;
  stages: MathStage[];
  getStageDifficulty: (stageId: MathStageId) => TrainingDifficulty;
  getDifficultyLabel: (difficulty: TrainingDifficulty) => string;
  onStageChange: (stageId: MathStageId) => void;
  onModeChange: (mode: MentalMathGameMode) => void;
  onToggleCustomOperation: (operation: CustomMathOperation | "all") => void;
  onSelectCustomRange: (rangeId: CustomMathRangeId) => void;
  missing: boolean;
  changeVariant: (active: boolean) => void;
  onStart: () => void;
}

export default function MentalMathStartPanel({
  highScore,
  isGauntletPreset,
  gameMode,
  selectedStageId,
  customConfig,
  customProfileSummary,
  stages,
  getStageDifficulty,
  getDifficultyLabel,
  onStageChange,
  onModeChange,
  onToggleCustomOperation,
  onSelectCustomRange,
  missing,
  changeVariant,
  onStart,
}: MentalMathStartPanelProps) {
  const isCustomStage = selectedStageId === CUSTOM_MATH_STAGE_ID;

  return (
    <TrainingStart
      gameId="mental-math"
      subtitle="选择运算范围和模式，挑战连续答对"
      action={gameMode === "timed" ? "开始 30 秒挑战" : "开始闯关"}
      best={highScore}
      onStart={onStart}
    >
      {!isGauntletPreset && (
        <TrainingVariant
          active={missing}
          onChange={changeVariant}
          classic="算结果"
          alternate="填空挑战"
          tip="例题 18 − ? = 7，选 11。空格可能出现在算式的不同位置。"
        />
      )}
      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">选择训练内容</Text>
          <View className="stage-grid">
            {stages.map((stage) => (
              <View
                key={stage.id}
                className={`stage-item ${selectedStageId === stage.id ? "stage-item-selected" : ""}`}
                onClick={() => onStageChange(stage.id)}
              >
                <View className="stage-item-header">
                  <Text className="stage-name">{stage.name}</Text>
                  <Text
                    className={`stage-difficulty stage-difficulty-${getStageDifficulty(stage.id)}`}
                  >
                    积分{getDifficultyLabel(getStageDifficulty(stage.id))}
                  </Text>
                </View>
                <Text className="stage-short-name">
                  {stage.id === CUSTOM_MATH_STAGE_ID
                    ? `${stage.shortName}: ${customProfileSummary}`
                    : stage.shortName}
                </Text>
                <Text className="stage-desc">{stage.summary}</Text>
              </View>
            ))}
          </View>
          {isCustomStage && (
            <View className="custom-panel">
              <View className="custom-group">
                <Text className="custom-label">运算</Text>
                <View className="custom-chip-row">
                  {CUSTOM_OPERATION_OPTIONS.map((operation) => {
                    const selected =
                      operation.id === "all"
                        ? customConfig.operations.length === 4
                        : customConfig.operations.includes(operation.id);
                    return (
                      <View
                        key={operation.id}
                        className={`custom-chip ${selected ? "custom-chip-selected" : ""}`}
                        onClick={() => onToggleCustomOperation(operation.id)}
                      >
                        <Text className="custom-chip-text">{operation.label}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
              <View className="custom-group">
                <Text className="custom-label">数字范围</Text>
                <View className="custom-chip-row">
                  {CUSTOM_RANGE_OPTIONS.map((range) => (
                    <View
                      key={range.id}
                      className={`custom-chip ${customConfig.rangeId === range.id ? "custom-chip-selected" : ""}`}
                      onClick={() => onSelectCustomRange(range.id)}
                    >
                      <Text className="custom-chip-text">{range.label}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>
          )}
        </View>
      )}

      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">选择模式</Text>
          <View className="training-choices">
            <View
              className={`training-choice ${gameMode === "timed" ? "training-chosen" : ""}`}
              onClick={() => onModeChange("timed")}
            >
              <View className="training-option">限时模式</View>
              <View className="training-caption">30秒倒计时</View>
            </View>
            <View
              className={`training-choice ${gameMode === "death" ? "training-chosen" : ""}`}
              onClick={() => onModeChange("death")}
            >
              <View className="training-option">闯关模式</View>
              <View className="training-caption">错一题就结束</View>
            </View>
          </View>
        </View>
      )}

      {!isGauntletPreset && <CoachPanel />}
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">从四个选项中选出正确答案。</Text>
        <Text className="training-rule">
          {gameMode === "timed"
            ? "30 秒内答对加 1 分，答错减 1 分，最低 0 分。"
            : "答对一题进一关，答错立即结束。"}
        </Text>
      </View>
    </TrainingStart>
  );
}
