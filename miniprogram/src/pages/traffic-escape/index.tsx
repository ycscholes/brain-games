import { useEffect, useState, useRef } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { TrainingStart } from "../../components/TrainingSurface";
import { readGameGauntletModePreset } from "../../utils/gameGauntlet";
import { goToGamePlay, replaceWithGamePlay } from "../../utils/gameRoute";
import { useAmbientMusic } from "../../hooks/useAmbientMusic";
import { usePageShare } from "../../utils/share";
import { challengeRange } from "./random";
import { createTrafficEscapeRun, startLevel, startRandom } from "./run";
import { chapterOf, chapters, readCampaign, total } from "./campaign";
import "./campaign.scss";

export default function TrafficEscapeStart() {
  usePageShare("pages/traffic-escape/index");
  const preset = readGameGauntletModePreset();
  const busy = useRef(false);
  const [progress, refresh] = useState(readCampaign);
  useDidShow(() => {
    busy.current = false;
    refresh(readCampaign());
  });
  useAmbientMusic(!preset);
  useEffect(() => {
    if (!preset || busy.current) return;
    busy.current = true;
    const run = createTrafficEscapeRun(preset.difficulty);
    void replaceWithGamePlay("traffic-escape", run.runId);
  }, [preset]);
  if (preset) return null;
  const { cleared, current, perfect } = progress;
  const chapter = chapterOf(current);
  const done = cleared === total;
  const levels = () => void Taro.navigateTo({ url: "/pages/traffic-escape/levels" });
  const start = (random = false) => {
    if (done && !random) return levels();
    if (busy.current) return;
    const run = random ? startRandom() : startLevel(current);
    if (run) {
      busy.current = true;
      void goToGamePlay("traffic-escape", run.runId).catch(() => {
        busy.current = false;
      });
    }
  };
  return (
    <TrainingStart
      gameId="traffic-escape"
      subtitle="调度车流，为红车打开出口"
      action={done ? "回顾关卡" : cleared ? "继续闯关" : "开始闯关"}
      actionDetail={done ? "全部通关" : `第 ${current} 关`}
      onStart={() => start()}
    >
      <View className="training-box">
        <View className="training-line">
          <Text className="training-heading">
            {done ? "六章全部通关" : `第 ${chapter + 1} 章 · ${chapters[chapter]}`}
          </Text>
          <Text className="training-link" onClick={levels}>
            选择关卡 ›
          </Text>
        </View>
        <View className="route-meter">
          {chapters.map((name, i) => (
            <View key={name} className="route-segment">
              <View
                className="route-fill"
                style={{ width: Math.max(0, Math.min(100, (cleared - 10 * i) * 10)) + "%" }}
              />
            </View>
          ))}
        </View>
        <View className="training-line">
          <Text className="route-count">
            已通关 {cleared} / {total}
          </Text>
          <Text className="route-star">★ 完美 {perfect} 关</Text>
        </View>
      </View>
      <View className="training-box route-random" onClick={() => start(true)}>
        <View className="training-line">
          <Text className="training-heading">随机挑战</Text>
          <Text className="training-link">来一盘 ›</Text>
        </View>
        <Text className="training-rule">
          按主线进度匹配 · 最优 {challengeRange(cleared).join("～")} 步
        </Text>
        <Text className="training-rule">独立计分，不影响主线解锁。</Text>
      </View>
      <View className="training-box">
        <Text className="training-heading">游戏规则</Text>
        <Text className="training-rule">沿车身方向拖动，松手停靠。一次移动多格也只算一步。</Text>
        <Text className="training-rule">
          红车到达右侧出口即可解锁下一关。无提示达到最优步数可获完美星。
        </Text>
      </View>
    </TrainingStart>
  );
}
