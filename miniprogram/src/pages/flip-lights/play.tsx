import { useEffect, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { useUnload } from "@tarojs/taro";
import { useGameClock } from "../../hooks/useGameClock";
import { usePlayObservation } from "../../utils/usePlayObservation";
import { playComplete, playTap } from "../../services/audio/audioFeedbackService";
import { goToGameResult, goToGameStart, readGameRouteParams } from "../../utils/gameRoute";
import { usePageShare } from "../../utils/share";
import {
  applyFlipLightsTool,
  abandonFlipLightsRun,
  getFlipLightsRunLevel,
  pressFlipLightsSwitch,
  readFlipLightsRun,
} from "./run";
import "./textures.scss";
import "./index.scss";

export default function FlipLightsPlay() {
  const clock = useGameClock();
  usePageShare("pages/flip-lights/index");
  const { runId = "" } = readGameRouteParams();
  const [run, setRun] = useState(() => readFlipLightsRun(runId));
  usePlayObservation(run);
  const level = run ? getFlipLightsRunLevel(run.payload) : undefined;
  const valid = run?.status === "active" && Boolean(level);
  useEffect(() => {
    if (!valid) void goToGameStart("flip-lights");
  }, [valid]);
  useUnload(() => abandonFlipLightsRun(runId, clock.now()));

  function press(cell: number) {
    const next = pressFlipLightsSwitch(runId, cell, clock.now());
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
  const { board, moves, history, hint, compact, legacy } = run.payload;
  const remaining = board.split("1").length - 1;
  function applyTool(action: "undo" | "reset" | "hint") {
    const next = applyFlipLightsTool(runId, action);
    if (!next) return;
    playTap();
    setRun((current) => current && { ...current, payload: next.payload });
  }
  return (
    <View className="flip-play story-radio">
      <View className="flip-hud">
        <View className="flip-heading">
          <Text>
            {level.tierLabel} · {run.payload.daily ? "每日电台" : `第 ${level.number} 关`}
          </Text>
          <Text className="flip-goal">熄灭所有灯</Text>
        </View>
      </View>
      <View className="flip-console art-radio">
        <View className="flip-stats">
          <View className="dial">
            剩余亮灯
            <Text key={remaining} className="flip-value">
              {remaining}
            </Text>
          </View>
          <View className="dial">
            目标步数<Text className="flip-value">{level.target}</Text>
          </View>
          <View className="dial">
            已用步数<Text className="flip-value">{moves}</Text>
          </View>
        </View>

        <View
          className="flip-board"
          style={{ gridTemplateColumns: `repeat(${level.columns}, minmax(0, 1fr))` }}
        >
          {Array.from(board, (lamp, cell) => {
            const lit = lamp === "1";
            return (
              <Button
                key={cell}
                className={`flip-cell${lit ? " flip-lit" : ""}${hint === cell ? " flip-hint" : ""}`}
                ariaLabel={`第 ${Math.floor(cell / level.columns) + 1} 行第 ${(cell % level.columns) + 1} 列，${lit ? "亮" : "灭"}${hint === cell ? "，建议点击" : ""}`}
                onClick={() => press(cell)}
              >
                <View className={`flip-lamp ${lit ? "art-glow" : "art-glass"}`} />
              </Button>
            );
          })}
        </View>
      </View>
      <Text className="flip-note">
        {typeof hint === "number"
          ? `试试第 ${Math.floor(hint / level.columns) + 1} 行第 ${(hint % level.columns) + 1} 列的绿框灯格`
          : moves >= level.target
            ? "超过目标也能通关，试试从上往下逐行熄灯"
            : "点一格，自己和上下左右亮灭互换，斜角不变"}
      </Text>
      {compact && !legacy && (
        <View className="flip-tools">
          <Button
            className={!history?.length ? "flip-disabled" : ""}
            disabled={!history?.length}
            onClick={() => applyTool("undo")}
          >
            ↶ 撤销
          </Button>
          <Button
            className={!moves ? "flip-disabled" : ""}
            disabled={!moves}
            onClick={() => applyTool("reset")}
          >
            ↻ 重置
          </Button>
          <Button
            className={hint !== undefined ? "flip-disabled" : ""}
            disabled={hint !== undefined}
            onClick={() => applyTool("hint")}
          >
            {hint !== undefined ? "提示已用" : "💡 提示 · 1 次"}
          </Button>
        </View>
      )}
    </View>
  );
}
