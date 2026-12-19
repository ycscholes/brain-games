import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { readRockPaperScissorsHighScore } from "./highScoreStorage";
import { createRockPaperScissorsRun } from "./run";

type Difficulty = 1 | 2 | 3 | 4;

const DIFFICULTY_CONFIG = {
  1: { label: "入门", time: 5 },
  2: { label: "简单", time: 4 },
  3: { label: "中等", time: 3 },
  4: { label: "困难", time: 2 },
} as const;

export default function RockPaperScissorsStart() {
  usePageShare("pages/rock-paper-scissors/index");
  const preset = readGameGauntletModePreset();
  const isGauntletPreset = preset !== null;
  const [difficulty, setDifficulty] = useState<Difficulty>(
    preset?.mode === "3" || preset?.difficulty === "hard" ? 3 : 1,
  );
  const [highScore, setHighScore] = useState(0);

  useEffect(() => {
    const record = readRockPaperScissorsHighScore(
      Taro.getStorageSync(`rps_highscore_D${difficulty}`),
    );
    setHighScore(record?.score ?? 0);
  }, [difficulty]);

  const startGame = () => {
    const rewardDifficulty: TrainingDifficulty = difficulty >= 3 ? "hard" : "normal";
    const run = createRockPaperScissorsRun(rewardDifficulty, difficulty >= 3 ? 3 : 1, difficulty);
    const url = `/pages/rock-paper-scissors/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (isGauntletPreset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (isGauntletPreset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TrainingStart
      gameId="rock-paper-scissors"
      subtitle="看清输、赢或平，再选出对应手势"
      best={highScore}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 看对手的手势，再看本轮目标。</Text>
        <Text className="training-rule">2. 例如对手出石头，想赢就出布，想输就出剪刀。</Text>
        <Text className="training-rule">3. 答错或超时，本局结束。</Text>
      </View>
      {!isGauntletPreset && (
        <View className="training-box">
          <Text className="training-heading">答题时间</Text>
          <View className="training-choices">
            {([1, 2, 3, 4] as Difficulty[]).map((value) => {
              const config = DIFFICULTY_CONFIG[value];
              return (
                <View
                  key={`diff-${value}`}
                  className={`training-choice ${difficulty === value ? "training-chosen" : ""}`}
                  onClick={() => setDifficulty(value)}
                >
                  <Text className="training-option">
                    {config.label} · {config.time} 秒
                  </Text>
                  <Text className="training-caption">
                    积分{getTrainingDifficultyLabel(value >= 3 ? "hard" : "normal")}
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
