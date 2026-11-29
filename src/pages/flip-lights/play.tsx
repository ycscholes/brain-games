import { useEffect, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { useUnload } from "@tarojs/taro";
import { playComplete, playTap } from "../../services/audio/audioFeedbackService";
import { goToGameResult, goToGameStart, readGameRouteParams } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import {
  abandonFlipLightsRun,
  getFlipLightsRunLevel,
  pressFlipLightsSwitch,
  readFlipLightsRun,
} from "./run";
import "./index.scss";

export default function FlipLightsPlay() {
  usePageShare("pages/flip-lights/index");
  const { runId = "" } = readGameRouteParams();
  const [run, setRun] = useState(() => readFlipLightsRun(runId));
  const level = run ? getFlipLightsRunLevel(run.payload) : undefined;
  const valid = run?.status === "active" && Boolean(level);
  useEffect(() => {
    if (!valid) void goToGameStart("flip-lights");
  }, [valid]);
  useUnload(() => abandonFlipLightsRun(runId));

  function press(cell: number) {
    const next = pressFlipLightsSwitch(runId, cell);
    if (!next) return;
    if (next.status === "settled") {
      playComplete();
      void goToGameResult("flip-lights", runId);
      return;
    }
    playTap();
    setRun((current) => (current ? { ...current, payload: next.payload } : null));
  }

  if (!run || !level || !valid) return null;
  const { board, moves } = run.payload;
  return (
    <View className="flip-page flip-play">
      <View className="play-hud">
        <Text className="section-title">
          {level.tierLabel} · 第 {level.number} 关
        </Text>
        <View className="flip-stats">
          <View>
            <Text>目标步数</Text>
            <Text className="flip-stat-value">{level.target}</Text>
          </View>
          <View>
            <Text>已用步数</Text>
            <Text className="flip-stat-value">{moves}</Text>
          </View>
        </View>
      </View>
      <View className="board-shell">
        <View
          className="flip-board"
          style={{ gridTemplateColumns: `repeat(${level.columns}, minmax(0, 1fr))` }}
        >
          {Array.from(board, (lamp, cell) => {
            const lit = lamp === "1";
            return (
              <Button
                key={cell}
                className={lit ? "flip-cell flip-lit" : "flip-cell"}
                ariaLabel={`第 ${Math.floor(cell / level.columns) + 1} 行第 ${(cell % level.columns) + 1} 列，${lit ? "亮" : "灭"}`}
                onClick={() => press(cell)}
              >
                <Text className="flip-lamp">{lit ? "亮" : "灭"}</Text>
              </Button>
            );
          })}
        </View>
      </View>
      <Text className="rule-item">点击灯格，翻转自身和上下左右相邻的灯。</Text>
    </View>
  );
}
