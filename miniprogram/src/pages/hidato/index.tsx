import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import TrainingVariant from "../../components/TrainingVariant";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { HIDATO_CONFIG } from "./gameLogic";
import { createHidatoRun } from "./run";

function readBest(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`hidato_best_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

export default function HidatoStart() {
  usePageShare("pages/hidato/index");
  const preset = readGameGauntletModePreset();
  useAmbientMusic(!preset);
  const isGauntletPreset = preset !== null;
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [descending, changeVariant] = useState(false);
  const [best, setBest] = useState(0);

  useEffect(() => setBest(readBest(difficulty)), [difficulty]);

  const startGame = () => {
    const run = createHidatoRun(difficulty, Date.now(), descending);
    const url = `/pages/hidato/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const renderDifficultyCard = (value: TrainingDifficulty) => (
    <View
      className={`training-choice ${difficulty === value ? "training-chosen" : ""}`}
      onClick={() => setDifficulty(value)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(value)}</Text>
      <Text className="training-caption">
        {HIDATO_CONFIG[value].rows} × {HIDATO_CONFIG[value].cols} ·{" "}
        {HIDATO_CONFIG[value].rows * HIDATO_CONFIG[value].cols} 格
      </Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="hidato"
      subtitle={
        descending
          ? "从最大数字倒数到 1"
          : difficulty === "hard"
            ? "只填空格，已知数字自动连接"
            : "从 1 出发，按顺序点击相邻格"
      }
      best={best}
      onStart={startGame}
    >
      {!isGauntletPreset && (
        <TrainingVariant
          active={descending}
          onChange={changeVariant}
          classic="顺数连线"
          alternate="倒数连线"
          tip="从最大数出发，每步减 1，沿相邻格连到 1。"
        />
      )}
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">
          1. 从{descending ? "最大数" : "1"}出发，按{descending ? "倒序" : "顺序"}点击相邻格。
        </Text>
        <Text className="training-rule">2. 正确路径会自动连线，错误和提示会扣分。</Text>
        <Text className="training-rule">3. 困难档会自动连接已知数字，只需依次点出缺失数字。</Text>
      </View>
      {!isGauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            {renderDifficultyCard("normal")}
            {renderDifficultyCard("hard")}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
