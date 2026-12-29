import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { PERFECT_KEY, perfectBoards } from "./gameLogic";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createNetwalkRun } from "./run";

function readBest(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`netwalk_best_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

function getDifficultyCopy(difficulty: TrainingDifficulty) {
  return difficulty === "hard" ? "5×5 · 更深的分支网络" : "4×4 · 快速接通全网";
}

export default function NetwalkStart() {
  usePageShare("pages/netwalk/index");
  const preset = readGameGauntletModePreset();
  useAmbientMusic(!preset);
  const isGauntletPreset = preset !== null;
  const [challenge, setChallenge] = useState(false);
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [perfect, setPerfect] = useState<string[]>([]);
  useDidShow(() => setPerfect([...perfectBoards(Taro.getStorageSync(PERFECT_KEY))]));
  const [best, setBest] = useState(0);

  useEffect(() => setBest(readBest(difficulty)), [difficulty]);

  const startGame = () => {
    const run = createNetwalkRun(difficulty, Date.now(), challenge);
    const url = `/pages/netwalk/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const difficultyCard = (value: TrainingDifficulty) => (
    <View
      className={`training-choice ${difficulty === value ? "training-chosen" : ""}`}
      onClick={() => setDifficulty(value)}
    >
      <Text className="training-option">{getTrainingDifficultyLabel(value)}</Text>
      <Text className="training-caption">{getDifficultyCopy(value)}</Text>
    </View>
  );

  return (
    <TrainingStart
      gameId="netwalk"
      subtitle="旋转线路，让每个终端接回核心"
      best={best}
      onStart={startGame}
    >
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
            <Text className="training-option">断电布线</Text>
          </View>
        </View>
        {challenge && (
          <Text className="training-rule">隐藏通电颜色和数量，靠接口方向接通全网。</Text>
        )}
        <Text className="training-rule">
          完美接通 {perfect.filter((id) => id.startsWith("network-" + difficulty + "-")).length} /
          96 · 不用提示，用最少次数接通
        </Text>
        <Text className="training-rule">1. 先看边角，接口不能朝外。点击顺时针旋转 90°。</Text>
        <Text className="training-rule">2. 接口必须两边同时对齐，才能点亮一条线路。</Text>
        <Text className="training-rule">
          3. 全部节点接回琥珀服务器即通关；少旋转、少提示得分更高。
        </Text>
      </View>
      {!isGauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">选择网络规模</Text>
          <View className="training-choices">
            {difficultyCard("normal")}
            {difficultyCard("hard")}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
