import { useRef, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import { settleGame } from "../../services/gameSettlementService";
import { usePageShare } from "../../utils/share";
import { deal, flip, scoreRound } from "./gameLogic";
import "./index.scss";

type Round = { board: number; moves: number; target: number; started: number; points?: number };

export default function FlipLights() {
  usePageShare("pages/flip-lights/index");
  const current = useRef<Round | null>(null);
  const [round, render] = useState<Round | null>(null);
  function update(next: Round) {
    current.current = next;
    render(next);
  }
  function start(target: number) {
    update({ board: deal(target), moves: 0, target, started: Date.now() });
  }
  function press(cell: number) {
    const active = current.current;
    if (!active?.board) return;
    const next = { ...active, moves: active.moves + 1, board: flip(active.board, cell) };
    update(next);
    if (next.board) return;
    const result = settleGame({
      gameId: "flip-lights", difficulty: next.target === 3 ? "normal" : "hard",
      mode: "cross-3x3", score: scoreRound(next.moves, next.target), outcome: "completed",
      durationSeconds: Math.floor((Date.now() - next.started) / 1000),
    });
    update({ ...next, points: result.awardedPoints });
  }
  return <View className="flip-radio">
    <Text className="flip-title">翻灯电台</Text>
    <View>点一盏灯，它和上下左右的灯都会翻转。把所有亮灯熄灭。</View>
    {round && <>
      <Text className="flip-meter">目标 {round.target} 步　／　已用 {round.moves} 步</Text>
      <View className="flip-panel">{Array.from({ length: 9 }, (_, cell) => {
        const lit = Boolean(round.board & (1 << cell));
        return <Button key={cell} className={lit ? "flip-lit" : "flip-dark"} ariaLabel={`第${cell + 1}盏灯，${lit ? "亮" : "灭"}`} onClick={() => press(cell)}>{lit ? "●" : "○"}</Button>;
      })}</View>
    </>}
    {round && !round.board && <View className="flip-result">全部熄灭 · {scoreRound(round.moves, round.target)} 分 · 宠物积分 +{round.points}</View>}
    {!round?.board && <View className="flip-controls">
      <Button onClick={() => start(3)}>普通 · 三步局</Button>
      <Button onClick={() => start(5)}>困难 · 五步局</Button>
    </View>}
  </View>;
}
