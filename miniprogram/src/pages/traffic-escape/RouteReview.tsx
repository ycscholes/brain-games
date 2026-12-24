import { useState } from "react";
import { View, Text } from "@tarojs/components";
import {
  createTrafficEscapeState,
  applyTrafficEscapeMove,
  type TrafficEscapePuzzle,
  solveTrafficEscapePuzzle,
} from "./gameLogic";

export default function RouteReview({ puzzle }: { puzzle: TrafficEscapePuzzle }) {
  const [step, setStep] = useState(0);
  const [moves, setMoves] = useState<typeof puzzle.solutionMoves>();
  if (!moves)
    return (
      <View
        className="training-choice"
        onClick={() =>
          setMoves(
            solveTrafficEscapePuzzle(puzzle, createTrafficEscapeState(puzzle)) ??
              puzzle.solutionMoves,
          )
        }
      >
        <Text className="training-option">逐步复盘参考路线</Text>
      </View>
    );
  const state = moves
    .slice(0, step)
    .reduce((s, m) => applyTrafficEscapeMove(puzzle, s, m).state, createTrafficEscapeState(puzzle));
  const next = moves[step];
  const car = state.vehicles.find((v) => v.id === next?.vehicleId);
  const unit = 100 / puzzle.size;
  return (
    <View className="training-box">
      <Text className="training-heading">
        {step} / {moves.length} 步 ·{" "}
        {car
          ? "蓝框车向" +
            (car.orientation === "horizontal"
              ? next.delta > 0
                ? "右"
                : "左"
              : next.delta > 0
                ? "下"
                : "上") +
            Math.abs(next.delta) +
            " 格"
          : "红车已到出口"}
      </Text>
      <View
        style={{
          position: "relative",
          width: "224px",
          height: "224px",
          margin: "12px auto",
          background: "#e8eef2",
          borderRadius: "10px",
        }}
      >
        {state.vehicles.map((v) => (
          <View
            key={v.id}
            style={{
              position: "absolute",
              boxSizing: "border-box",
              top: v.row * unit + "%",
              left: v.col * unit + "%",
              height: (v.orientation === "vertical" ? v.length : 1) * unit + "%",
              width: (v.orientation === "horizontal" ? v.length : 1) * unit + "%",
              borderRadius: "9px",
              border: v === car ? "4px solid #1557cf" : "2px solid white",
              background: v.isTarget ? "#ff887c" : v === car ? "#8ed7ff" : "#839baa",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#142d46",
            }}
          >
            <Text>
              {v === car
                ? v.orientation === "vertical"
                  ? next.delta > 0
                    ? "↓"
                    : "↑"
                  : next.delta > 0
                    ? "→"
                    : "←"
                : v.isTarget
                  ? "出"
                  : ""}
            </Text>
          </View>
        ))}
      </View>
      <View className="training-choices">
        {["收起", "上一步", next ? "下一步" : "从头看"].map((label, i) => (
          <View
            key={label}
            className="training-choice"
            onClick={() => {
              if (!i) setMoves(undefined);
              setStep(i === 1 ? Math.max(0, step - 1) : i && next ? step + 1 : 0);
            }}
          >
            <Text className="training-option">{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
