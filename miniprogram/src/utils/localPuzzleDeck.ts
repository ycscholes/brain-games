import Taro from "@tarojs/taro";
import { drawDeck } from "./puzzleDeck";
import type { TrainingDifficulty } from "./trainingStorage";

export function nextPuzzles(
  game: "tents-camp" | "netwalk" | "loop-line",
  difficulty: TrainingDifficulty,
  size: number,
  count = 1,
  arrange?: (order: number[]) => number[],
) {
  const key = `puzzle_deck_v1_${game}_${difficulty}`;
  const { draw, next } = drawDeck(size, count, Taro.getStorageSync(key));
  if (arrange && next.cursor === count) {
    next.order = arrange(next.order);
    draw.splice(0, count, ...next.order.slice(0, count));
  }
  Taro.setStorageSync(key, next);
  return draw;
}
