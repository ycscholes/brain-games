import { useCallback, useEffect, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow, useLoad } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { createNumberOrderRun } from "./run";

const STORAGE_KEY_PREFIX = "number_order_best";

function readBestScore(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

export default function NumberOrderStart() {
  usePageShare("pages/number-order/index");
  const gauntletPreset = readGameGauntletModePreset();
  const isGauntletPreset = gauntletPreset !== null;
  const [rewardDifficulty, setRewardDifficulty] = useState<TrainingDifficulty>(
    gauntletPreset?.difficulty ?? "normal",
  );
  const [best, setBest] = useState(0);
  useAmbientMusic(!isGauntletPreset);
  const refreshBest = useCallback(
    () => setBest(readBestScore(rewardDifficulty)),
    [rewardDifficulty],
  );
  useLoad(refreshBest);
  useDidShow(refreshBest);
  useEffect(refreshBest, [refreshBest]);

  const startGame = useCallback(() => {
    const run = createNumberOrderRun(rewardDifficulty);
    const query = buildGameRouteQuery(run.runId, readGameRouteParams());
    void (isGauntletPreset ? Taro.redirectTo : Taro.navigateTo)({
      url: `/pages/number-order/play?${query}`,
    });
  }, [isGauntletPreset, rewardDifficulty]);

  useEffect(() => {
    if (isGauntletPreset) startGame();
  }, [isGauntletPreset, startGame]);

  const renderDifficultyCard = (difficulty: TrainingDifficulty, copy: string) => (
    <View
      className={`training-choice ${rewardDifficulty === difficulty ? "training-chosen" : ""}`}
      onClick={() => setRewardDifficulty(difficulty)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(difficulty)}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="number-order"
      subtitle="记住星点闪现的路径并按顺序连回"
      best={best}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 观察星点依次闪现的路径。</Text>
        <Text className="training-rule">2. 回响结束后，按原顺序点亮星链。</Text>
        <Text className="training-rule">3. 错误后会回放正确路径和本题得分。</Text>
      </View>
      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            {renderDifficultyCard("normal", "3-5 步星链 · 播放更舒缓")}
            {renderDifficultyCard("hard", "4-7 步星链 · 节奏更紧")}
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
