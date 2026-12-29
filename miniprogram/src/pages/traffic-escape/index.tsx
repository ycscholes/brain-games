import { useCallback, useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { getCurrentInstance, useDidShow, useLoad } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { usePageShare } from "../../utils/share";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { createTrafficEscapeRun, readRouteProgress, nextRouteIndex } from "./run";

const STORAGE_KEY_PREFIX = "traffic_escape_best";
const readBestScore = (difficulty: TrainingDifficulty) =>
  Number(Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) || 0) || 0;
const getDifficultyCopy = (difficulty: TrainingDifficulty) =>
  difficulty === "hard" ? "6×6 · 十车 · 最少 8–9 步" : "6×6 · 八车 · 最少 3–7 步";

function getForwardedGauntletQuery(runId: string) {
  const params = getCurrentInstance().router?.params ?? {};
  return Object.entries({ ...params, runId })
    .filter(([, value]) => typeof value === "string")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value as string)}`)
    .join("&");
}

export default function TrafficEscapeStart() {
  usePageShare("pages/traffic-escape/index");
  const gauntletPreset = readGameGauntletModePreset();
  const [difficulty, setDifficulty] = useState<TrainingDifficulty>(
    gauntletPreset?.difficulty ?? "normal",
  );
  const [routes, setRoutes] = useState(readRouteProgress);
  useDidShow(() => setRoutes(readRouteProgress()));
  const [best, setBest] = useState(0);
  useAmbientMusic(!gauntletPreset);
  const refreshBest = useCallback(() => setBest(readBestScore(difficulty)), [difficulty]);
  useLoad(refreshBest);
  useDidShow(refreshBest);
  useEffect(refreshBest, [refreshBest]);
  const startGame = useCallback(() => {
    const run = createTrafficEscapeRun(
      difficulty,
      difficulty === "hard" && !gauntletPreset ? nextRouteIndex() : Date.now(),
    );
    const query = getForwardedGauntletQuery(run.runId);
    void (gauntletPreset ? Taro.redirectTo : Taro.navigateTo)({
      url: `/pages/traffic-escape/play?${query}`,
    });
  }, [difficulty, gauntletPreset]);
  useEffect(() => {
    if (gauntletPreset) startGame();
  }, [gauntletPreset, startGame]);
  return (
    <TrainingStart
      gameId="traffic-escape"
      subtitle="调度车流，为红车打开出口"
      actionDetail={getTrainingDifficultyLabel(difficulty)}
      best={best}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 车辆只能沿朝向直线移动，不能转弯。</Text>
        <Text className="training-rule">2. 按住车辆拖动，松手停靠。一次拖动多格也只算一步。</Text>
        <Text className="training-rule">3. 红车抵达右侧出口即通关；少移动、少提示得分更高。</Text>
      </View>
      {!gauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">选择路线难度</Text>
          {difficulty === "hard" && (
            <Text className="training-rule">
              已通关 {routes.filter(Boolean).length}/{routes.length} · 无提示达标{" "}
              {routes.filter((value) => value === 2).length} 盘。优先挑战未过关车阵，再优化步数。
            </Text>
          )}
          <View className="training-choices">
            {(["normal", "hard"] as const).map((value) => (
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
