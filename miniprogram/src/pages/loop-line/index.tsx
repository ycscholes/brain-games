import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createLoopLineRun } from "./run";

function readBest(difficulty: TrainingDifficulty) {
  const value = Number(Taro.getStorageSync(`loop_line_best_${difficulty}`) || 0);
  return Number.isFinite(value) ? value : 0;
}

function getDifficultyCopy(difficulty: TrainingDifficulty) {
  return difficulty === "hard" ? "6 × 6 · 更多转折与隐藏线索" : "5 × 5 · 适合熟悉单环规则";
}

export default function LoopLineStart() {
  usePageShare("pages/loop-line/index");
  const preset = readGameGauntletModePreset();
  useAmbientMusic(!preset);
  const isGauntletPreset = preset !== null;
  const [challenge, setChallenge] = useState(false);
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [best, setBest] = useState(0);

  useEffect(() => setBest(readBest(difficulty)), [difficulty]);

  const startGame = () => {
    const run = createLoopLineRun(difficulty, Date.now(), challenge);
    const url = `/pages/loop-line/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TrainingStart
      gameId="loop-line"
      subtitle="读懂数字，画出唯一不断开的闭环"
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
            <Text className="training-option">一笔成环</Text>
          </View>
        </View>
        {!challenge && (
          <Text className="training-rule">任选一边画线或标记排除，再点取消。红点表示分叉。</Text>
        )}
        {challenge && (
          <Text className="training-rule">从任意一边起笔，只能沿两个端点续画。走错可撤销。</Text>
        )}
        <Text className="training-rule">每档 96 盘 · 全部玩过再进入下一轮</Text>
        <Text className="training-rule">1. 数字表示它四边经过的线段数量。</Text>
        <Text className="training-rule">2. 每个交点只能经过 0 或 2 段线。</Text>
        <Text className="training-rule">3. 所有线段最后必须组成唯一闭环。</Text>
      </View>
      {!isGauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">选择难度</Text>
          <View className="training-choices">
            {(["normal", "hard"] as TrainingDifficulty[]).map((value) => (
              <View
                key={value}
                className={`training-choice ${difficulty === value ? "training-chosen" : ""}`}
                onClick={() => setDifficulty(value)}
              >
                <Text className="training-option">{getTrainingDifficultyLabel(value)}</Text>
                <Text className="training-caption">{getDifficultyCopy(value)}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
