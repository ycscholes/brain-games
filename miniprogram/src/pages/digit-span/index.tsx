import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import type { TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createNumberOrderRun } from "../number-order/run";
import { practiceKey, practiceStart } from "./practice";
import { createDigitSpanRun } from "./run";

function readBest(stars: boolean, difficulty: TrainingDifficulty) {
  const prefix = stars ? "number_order_best" : "digit_span_best";
  const value = Number(
    Taro.getStorageSync(`${prefix}_${difficulty}`) ||
      (!stars && difficulty === "normal" ? Taro.getStorageSync(prefix) : 0),
  );
  return Number.isFinite(value) ? value : 0;
}

export default function DigitSpanStart() {
  const preset = readGameGauntletModePreset();
  useAmbientMusic(!preset);
  const [stars, setStars] = useState(() => !preset && readGameRouteParams().mode === "stars");
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(preset?.difficulty ?? "normal");
  const [best, setBest] = useState(() => readBest(stars, difficulty));
  usePageShare(stars ? "pages/number-order/index" : "pages/digit-span/index");
  const [warmup, setWarmup] = useState(false);
  const [records, setRecords] = useState([0, 0]);
  const refreshRecords = () =>
    setRecords(
      (["reverse", "ordered"] as const).map(
        (mode) => Number(Taro.getStorageSync(practiceKey(mode, difficulty))) || 0,
      ),
    );
  useDidShow(() => {
    setBest(readBest(stars, difficulty));
    refreshRecords();
  });
  useEffect(refreshRecords, [difficulty]);
  useEffect(() => setBest(readBest(stars, difficulty)), [stars, difficulty]);

  function startGame() {
    const run = stars ? createNumberOrderRun(difficulty) : createDigitSpanRun(difficulty);
    const url = `/pages/${run.gameId}/play?${buildGameRouteQuery(run.runId)}`;
    void (preset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  }

  useEffect(() => {
    if (preset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (preset) return null;
  return (
    <TrainingStart
      gameId="digit-span"
      subtitle={stars ? "记住亮起的位置，按顺序连回星链" : "记住依次出现的数字，再按原顺序输入"}
      best={best}
      action={stars ? "开始星链回响" : "开始数字记忆"}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">记忆模式</Text>
        <View className="training-choices">
          <View
            className={`training-choice ${!stars ? "training-chosen" : ""}`}
            onClick={() => setStars(false)}
          >
            <Text className="training-option">数字广度</Text>
            <Text className="training-caption">记数字 · 逐轮加长</Text>
          </View>
          <View
            className={`training-choice ${stars ? "training-chosen" : ""}`}
            onClick={() => setStars(true)}
          >
            <Text className="training-option">星链回响</Text>
            <Text className="training-caption">记位置 · 8 张星图</Text>
          </View>
        </View>
        <Text className="training-rule">
          {stars
            ? "星点闪完再点。完整连对一条星链才得分，点错后会回放正确路径。"
            : "每答对一轮增加一位，答错结束。成绩是成功记住的最长位数。"}
        </Text>
      </View>
      <View className="training-box">
        <Text className="training-heading">难度</Text>
        <View className="training-choices">
          <View
            className={`training-choice ${difficulty === "normal" ? "training-chosen" : ""}`}
            onClick={() => setDifficulty("normal")}
          >
            <Text className="training-option">普通</Text>
            <Text className="training-caption">
              {stars ? "3–5 步 · 舒缓" : "3 位起 · 每位 1 秒"}
            </Text>
          </View>
          <View
            className={`training-choice ${difficulty === "hard" ? "training-chosen" : ""}`}
            onClick={() => setDifficulty("hard")}
          >
            <Text className="training-option">困难</Text>
            <Text className="training-caption">
              {stars ? "4–7 步 · 快速" : "4 位起 · 每位 0.8 秒"}
            </Text>
          </View>
        </View>
      </View>
      {!stars && (
        <View className="training-box">
          <Text className="training-heading">顺序变换 · 练习不计分</Text>
          {records.some((n) => practiceStart(difficulty, n) > practiceStart(difficulty, 0)) && (
            <View className="training-choice" onClick={() => setWarmup(!warmup)}>
              <Text className="training-option">
                {warmup ? "从基础开始 · 切换到自适应" : "按纪录热身 · 切换到基础"}
              </Text>
            </View>
          )}
          <View className="training-choices">
            {["reverse", "ordered"].map((mode, i) => (
              <View
                key={mode}
                className="training-choice"
                onClick={() =>
                  void Taro.navigateTo({
                    url: `/pages/digit-span/play?${mode}=1&difficulty=${difficulty}&base=${Number(warmup)}`,
                  })
                }
              >
                <Text className="training-option">{i ? "排序练习" : "倒序练习"}</Text>
                <Text className="training-caption">{i ? "382 → 238" : "382 → 283"}</Text>
                <Text className="training-caption">
                  {practiceStart(difficulty, warmup ? 0 : records[i])} 位起
                  {records[i] ? ` · 最长 ${records[i]} 位` : ""}
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </TrainingStart>
  );
}
