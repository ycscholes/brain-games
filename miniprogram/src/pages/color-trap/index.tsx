import { useCallback, useEffect, useState } from "react";
import { View, Text } from "@tarojs/components";
import Taro, { useDidShow, useLoad } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { createColorTrapRun } from "./run";

const STORAGE_KEY_PREFIX = "color_trap_best";

function readBestScore(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

export default function ColorTrapStart() {
  usePageShare("pages/color-trap/index");
  const gauntletPreset = readGameGauntletModePreset();
  const isGauntletPreset = gauntletPreset !== null;
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(
    gauntletPreset?.difficulty ?? "normal",
  );
  const [best, setBest] = useState(0);
  useAmbientMusic(!isGauntletPreset);

  const refreshBest = useCallback(() => setBest(readBestScore(difficulty)), [difficulty]);
  useLoad(refreshBest);
  useDidShow(refreshBest);
  useEffect(refreshBest, [refreshBest]);

  const startGame = useCallback(() => {
    const run = createColorTrapRun(difficulty);
    const query = buildGameRouteQuery(run.runId, readGameRouteParams());
    void (isGauntletPreset ? Taro.redirectTo : Taro.navigateTo)({
      url: `/pages/color-trap/play?${query}`,
    });
  }, [difficulty, isGauntletPreset]);

  useEffect(() => {
    if (isGauntletPreset) startGame();
  }, [isGauntletPreset, startGame]);

  const renderDifficultyCard = (nextDifficulty: TrainingDifficulty, copy: string) => (
    <View
      className={`training-choice ${difficulty === nextDifficulty ? "training-chosen" : ""}`}
      onClick={() => setDifficulty(nextDifficulty)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(nextDifficulty)}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="color-trap"
      subtitle="在文字含义和字体颜色之间快速切换"
      best={best}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 每局 8 题，按提示选择颜色。</Text>
        <Text className="training-rule">2. “字体颜色”看字的颜色，“文字含义”看字本身。</Text>
        <Text className="training-rule">3. 快速答对和连续答对会获得额外得分。</Text>
      </View>

      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            {renderDifficultyCard("normal", "规则交替 · 节奏舒缓")}
            {renderDifficultyCard("hard", "连续看字色 · 限时更紧")}
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
