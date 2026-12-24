import { useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { usePageShare } from "../../utils/share";
import { buildGameRouteQuery, readGameRouteParams } from "../../utils/gameRoute";
import { createTwentyFourRun } from "./run";
import { GAME_SECONDS } from "./gameLogic";

const STORAGE_KEY_PREFIX = "twenty_four_best";

export default function TwentyFourStart() {
  usePageShare("pages/twenty-four/index");
  const preset = readGameGauntletModePreset();
  const [best, setBest] = useState(0);

  useEffect(() => {
    const value = Number(
      Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_normal`) ||
        Taro.getStorageSync(STORAGE_KEY_PREFIX),
    );
    setBest(Number.isFinite(value) ? value : 0);
  }, []);

  const startGame = () => {
    const run = createTwentyFourRun(preset?.difficulty ?? "normal");
    const url = `/pages/twenty-four/play?${buildGameRouteQuery(run.runId, readGameRouteParams())}`;
    void (preset ? Taro.redirectTo({ url }) : Taro.navigateTo({ url }));
  };

  useEffect(() => {
    if (preset) startGame();
    // Gauntlet enters a configured run without showing the normal start controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TrainingStart
      gameId="twenty-four"
      subtitle="用四个数字和四则运算凑出 24"
      action={`开始 ${GAME_SECONDS} 秒挑战`}
      best={best}
      onStart={startGame}
    >
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">1. 每轮四张数字牌都必须使用一次。</Text>
        <Text className="training-rule">2. 可以使用 +、-、×、÷ 和括号。</Text>
        <Text className="training-rule">
          3. 数字范围为 1 至 10，初始每题 2 分，每答对 3 题后续每题加 1 分。
        </Text>
      </View>

      <View className="training-box">
        <View
          className="training-choice"
          onClick={() => void Taro.navigateTo({ url: "/pages/twenty-four/play?practice=1" })}
        >
          <Text className="training-option">不限时练习</Text>
          <Text className="training-caption">可看解法、换题，不计分也不写入训练记录</Text>
        </View>
        <View className="training-choices training-three">
          <View className="training-choice">
            <Text className="training-option">{GAME_SECONDS}s</Text>
            <Text className="training-caption">固定限时</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">1-10</Text>
            <Text className="training-caption">数字范围</Text>
          </View>
          <View className="training-choice">
            <Text className="training-option">+2</Text>
            <Text className="training-caption">起始单题</Text>
          </View>
        </View>
      </View>
    </TrainingStart>
  );
}
