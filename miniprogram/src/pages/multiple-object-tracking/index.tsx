import { useCallback, useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow, useLoad } from "@tarojs/taro";
import TrainingVariant from "../../components/TrainingVariant";
import { TrainingStart } from "../../components/TrainingSurface";
import { getTrainingDifficultyLabel, type TrainingDifficulty } from "../../utils/trainingStorage";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import {
  getBoardSize,
  INITIAL_TARGET_COUNT,
  MAX_TARGET_COUNT,
  TRACKING_DURATION,
} from "./gameLogic";
import { createMultipleObjectTrackingRun } from "./run";
import { readBestScore } from "./bestScore";

export default function MultipleObjectTrackingStart() {
  usePageShare("pages/multiple-object-tracking/index");
  const gauntletPreset = readGameGauntletModePreset();
  const isGauntletPreset = gauntletPreset !== null;
  const [rewardDifficulty, setRewardDifficulty] = useState<TrainingDifficulty>(
    gauntletPreset?.difficulty ?? "normal",
  );
  const [occlusion, changeVariant] = useState(false);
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
    const run = createMultipleObjectTrackingRun(
      rewardDifficulty,
      Date.now(),
      getBoardSize(Taro.getWindowInfo().windowWidth),
      occlusion,
    );
    const query = buildGameRouteQuery(run.runId, readGameRouteParams());
    void (isGauntletPreset ? Taro.redirectTo : Taro.navigateTo)({
      url: `/pages/multiple-object-tracking/play?${query}`,
    });
  }, [isGauntletPreset, occlusion, rewardDifficulty]);

  useEffect(() => {
    if (isGauntletPreset) startGame();
  }, [isGauntletPreset, startGame]);

  return (
    <TrainingStart
      gameId="multiple-object-tracking"
      subtitle="在移动干扰中持续锁定目标圆圈"
      actionDetail={`追踪 ${INITIAL_TARGET_COUNT[rewardDifficulty]} 个`}
      best={best}
      onStart={startGame}
    >
      {!isGauntletPreset && (
        <TrainingVariant
          active={occlusion}
          onChange={changeVariant}
          classic="持续追踪"
          alternate="隐踪挑战"
          tip="移动中途圆圈会短暂消失，按速度和方向预判它们重现的位置。"
        />
      )}
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">
          1. 先记住高亮的 {INITIAL_TARGET_COUNT[rewardDifficulty]} 个目标圆圈。
        </Text>
        <Text className="training-rule">
          2. 圆圈会移动 {TRACKING_DURATION[rewardDifficulty] / 1000} 秒，碰撞时会反弹。
        </Text>
        <Text className="training-rule">3. 停止后点击选出目标并提交，必须全部正确才算过关。</Text>
        <Text className="training-rule">
          4. 每轮成功后自动进入下一轮，目标数最多 4 个，速度持续提升。
        </Text>
      </View>

      <View className="training-box">
        <Text className="training-heading">当前设定</Text>
        <View className="training-choices training-three">
          <View className="training-choice">
            <Text className="training-option">{INITIAL_TARGET_COUNT[rewardDifficulty]}</Text>
            <Text className="training-caption">起始目标</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">{TRACKING_DURATION[rewardDifficulty] / 1000}s</Text>
            <Text className="training-caption">移动时长</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">{MAX_TARGET_COUNT}</Text>
            <Text className="training-caption">目标上限</Text>
          </View>
        </View>
      </View>

      {!isGauntletPreset ? (
        <View className="training-box">
          <Text className="training-heading">难度</Text>
          <View className="training-choices">
            {(["normal", "hard"] as const).map((difficulty) => (
              <View
                key={difficulty}
                className={`training-choice ${rewardDifficulty === difficulty ? "training-chosen" : ""}`}
                onClick={() => setRewardDifficulty(difficulty)}
              >
                <Text className="training-option">{getTrainingDifficultyLabel(difficulty)}</Text>
                <Text className="training-caption">
                  {INITIAL_TARGET_COUNT[difficulty]} 个目标 · {TRACKING_DURATION[difficulty] / 1000}{" "}
                  秒
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </TrainingStart>
  );
}
