import { useRef, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { replaceWithGamePlay } from "../../utils/gameRoute";
import { chapterOf, chapters, readCampaign } from "./campaign";
import { startLevel } from "./run";
import "../../components/TrainingSurface.scss";
import "./campaign.scss";

export default function Levels() {
  const [{ current, records, cleared, perfect }] = useState(readCampaign);
  const [chapter, select] = useState(chapterOf(current));
  const busy = useRef(false);
  const play = (level: number) => {
    if (busy.current) return;
    const run = startLevel(level);
    if (!run) return void Taro.showToast({ title: "请先通过第 " + current + " 关", icon: "none" });
    busy.current = true;
    void replaceWithGamePlay("traffic-escape", run.runId, {}).catch(() => {
      busy.current = false;
    });
  };
  return (
    <View className="training-sheet story-traffic-escape">
      <View className="training-cover">
        <Text className="training-title">选择关卡</Text>
        <Text className="training-lead">
          已通关 {cleared} / 60　·　★ 完美 {perfect} 关
        </Text>
      </View>
      {chapters.map((name, i) => {
        const count = Math.max(0, Math.min(10, cleared - i * 10));
        return (
          <View key={name} className="training-box">
            <View className="training-line route-chapter" onClick={() => select(chapter === i ? -1 : i)}>
              <Text className="training-heading">
                第 {i + 1} 章 · {name}
              </Text>
              <Text className="route-count">
                {count} / 10　{chapter === i ? "−" : "＋"}
              </Text>
            </View>
            {chapter === i && (
              <View className="route-grid">
                {Array.from({ length: 10 }, (_, k) => {
                  const n = i * 10 + k + 1;
                  const r = records[n - 1];
                  const state = r
                    ? r.perfect
                      ? "star"
                      : "clear"
                    : n === current
                      ? "next"
                      : "locked";
                  return (
                    <View key={n} className={"route-tile route-" + state} onClick={() => play(n)}>
                      <Text className="route-number">
                        {r ? (r.perfect ? "★ " : "✓ ") : ""}
                        {n}
                      </Text>
                      <Text>{r ? r.moves + " 步" : n === current ? "挑战" : "未解锁"}</Text>
                      {r && <Text>{r.seconds} 秒</Text>}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
