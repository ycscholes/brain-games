import Taro from "@tarojs/taro";
import { drawDeck } from "./puzzleDeck";
import type { TrainingDifficulty } from "./trainingStorage";

export function nextPuzzles(
  game: "tents-camp" | "netwalk" | "loop-line",
  difficulty: TrainingDifficulty,
  size: number,
  count = 1,
) {
  const key = `puzzle_deck_v1_${game}_${difficulty}`;
  const { draw, next } = drawDeck(size, count, Taro.getStorageSync(key));
  Taro.setStorageSync(key, next);
  return draw;
}
