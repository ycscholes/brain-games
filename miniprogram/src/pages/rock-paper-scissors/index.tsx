import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { readRockPaperScissorsHighScore } from "./highScoreStorage";
import { variants, type Variant } from "./gameLogic";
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
  useAmbientMusic(!preset);
  const isGauntletPreset = preset !== null;
  const [difficulty, setDifficulty] = useState<Difficulty>(
    preset?.mode === "3" || preset?.difficulty === "hard" ? 3 : 1,
  );
  const [variant, setVariant] = useState<Variant>("classic");
  const [bestChain, setBestChain] = useState(0);
  const refreshChain = () =>
    setBestChain(Number(Taro.getStorageSync(`rps_chain_${variant}_${difficulty}`)) || 0);
  useDidShow(refreshChain);
  useEffect(refreshChain, [difficulty, variant]);
  const [highScore, setHighScore] = useState(0);

  useEffect(() => {
    const record = readRockPaperScissorsHighScore(
      Taro.getStorageSync(`rps_highscore_D${difficulty}`),
    );
    setHighScore(record?.score ?? 0);
  }, [difficulty]);

  const startGame = () => {
    const rewardDifficulty: TrainingDifficulty = difficulty >= 3 ? "hard" : "normal";
    const run = createRockPaperScissorsRun(
      rewardDifficulty,
      difficulty >= 3 ? 3 : 1,
      difficulty,
      Date.now(),
      variant,
    );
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
        <View className="training-choices training-three">
          {(Object.keys(variants) as Variant[]).map((key) => (
            <View
              key={key}
              className={`training-choice ${variant === key ? "training-chosen" : ""}`}
              onClick={() => setVariant(key)}
            >
              <Text className="training-option">{variants[key]}</Text>
            </View>
          ))}
        </View>
        <Text className="training-heading">
          {variants[variant]} · 本档最长连对 {bestChain} 题
        </Text>
        <Text className="training-rule">
          {variant === "recall"
            ? "首题按当前手势出拳。之后对上一题的手势出拳，同时记住这次的新手势。"
            : variant === "chain"
              ? "先推算电脑的手势，再按目标出拳。例如电脑要赢石头，它会出布，你想赢就出剪刀。"
              : "看对手的手势，再看本轮目标。"}
        </Text>
        <Text className="training-rule">石头胜剪刀，剪刀胜布，布胜石头。</Text>
        <Text className="training-rule">答错或超时结束。40 分封顶后仍可挑战连对纪录。</Text>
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
