import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import Lesson from "./Lesson";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createTentsCampRun } from "./run";

function readBest(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`tents_camp_best_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

export default function TentsCampStart() {
  usePageShare("pages/tents-camp/index");
  const preset = readGameGauntletModePreset();
  useAmbientMusic(!preset);
  const isGauntletPreset = preset !== null;
  const [challenge, setChallenge] = useState(false);
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [best, setBest] = useState(0);

  useEffect(() => setBest(readBest(difficulty)), [difficulty]);

  const startGame = () => {
    const run = createTentsCampRun(difficulty, Date.now(), challenge);
    const url = `/pages/tents-camp/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const renderDifficultyCard = (value: TrainingDifficulty, copy: string) => (
    <View
      className={`training-choice ${difficulty === value ? "training-chosen" : ""}`}
      onClick={() => setDifficulty(value)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(value)}</Text>
      <Text className="training-caption">{copy}</Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="tents-camp"
      subtitle="根据树和行列数字布置帐篷"
      best={best}
      onStart={startGame}
    >
      {!isGauntletPreset && <Lesson />}
      <View className="training-box">
        <View className="training-choices">
          <View
            className={`training-choice ${!challenge ? "training-chosen" : ""}`}
            onClick={() => setChallenge(false)}
          >
            <Text className="training-option">经典</Text>
          </View>
          <View
            className={`training-choice ${challenge ? "training-chosen" : ""}`}
            onClick={() => setChallenge(true)}
          >
            <Text className="training-option">缺失线索</Text>
          </View>
        </View>
        {challenge && (
          <Text className="training-rule">
            隐藏一行和一列的数量。用帐篷总数减去其余数字来推算。
          </Text>
        )}
        <Text className="training-rule">每档 96 盘 · 全部玩过再进入下一轮</Text>
        <Text className="training-rule">
          1. 每棵树旁边要有一个帐篷，帐篷只能放在上下左右相邻格。
        </Text>
        <Text className="training-rule">2. 帐篷之间不能相邻，包含斜向相邻。</Text>
        <Text className="training-rule">3. 边缘数字表示该行或该列需要的帐篷数量。</Text>
      </View>
      {!isGauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            {renderDifficultyCard("normal", "6x6 · 5 顶帐篷")}
            {renderDifficultyCard("hard", "7x7 · 6 顶帐篷")}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
