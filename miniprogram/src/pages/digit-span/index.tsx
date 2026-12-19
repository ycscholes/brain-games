import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import type { TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createDigitSpanRun } from "./run";

const INITIAL_LENGTH: Record<TrainingDifficulty, number> = { normal: 3, hard: 4 };
const STORAGE_KEY_PREFIX = "digit_span_best";

function readBest(difficulty: TrainingDifficulty) {
  const value = Number(
    Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) ||
      (difficulty === "normal" ? Taro.getStorageSync(STORAGE_KEY_PREFIX) : 0),
  );
  return Number.isFinite(value) ? value : 0;
}

export default function DigitSpanStart() {
  usePageShare("pages/digit-span/index");
  const preset = readGameGauntletModePreset();
  const isGauntletPreset = preset !== null;
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [best, setBest] = useState(0);

  useEffect(() => {
    setBest(readBest(difficulty));
  }, [difficulty]);

  const startGame = () => {
    const run = createDigitSpanRun(difficulty);
    const url = `/pages/digit-span/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TrainingStart
      gameId="digit-span"
      subtitle="按顺序回忆完整数字串"
      best={best}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 每轮从 3 位数字开始，数字逐个展示，每个持续 1 秒。</Text>
        <Text className="training-rule">2. 展示结束后，使用数字键盘输入完整序列。</Text>
        <Text className="training-rule">3. 回答正确则长度 +1，回答错误则本局结束。</Text>
        <Text className="training-rule">4. 最终得分等于你成功记住的最大长度。</Text>
      </View>

      <View className="training-box">
        <Text className="training-heading">训练提示</Text>
        <View className="training-choices">
          <View className="training-choice">
            <Text className="training-option">{INITIAL_LENGTH[difficulty]}</Text>
            <Text className="training-caption">起始位数</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">{Math.max(best, INITIAL_LENGTH[difficulty])}</Text>
            <Text className="training-caption">当前挑战线</Text>
          </View>
        </View>
      </View>

      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            <View
              className={`training-choice ${difficulty === "normal" ? "training-chosen" : ""}`}
              onClick={() => setDifficulty("normal")}
            >
              <Text className="training-option">普通</Text>
              <Text className="training-caption">3 位起步 · 1.0x</Text>
            </View>
            <View
              className={`training-choice ${difficulty === "hard" ? "training-chosen" : ""}`}
              onClick={() => setDifficulty("hard")}
            >
              <Text className="training-option">困难</Text>
              <Text className="training-caption">4 位起步 · 1.5x</Text>
            </View>
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
