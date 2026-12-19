import Taro from "@tarojs/taro";
import type { TrainingDifficulty } from "../../utils/trainingStorage";
import { STORAGE_KEY_PREFIX } from "./gameLogic";

export function readBestScore(difficulty: TrainingDifficulty) {
  const value = Number(
    Taro.getStorageSync(`${STORAGE_KEY_PREFIX}_${difficulty}`) ||
      (difficulty === "normal" ? Taro.getStorageSync(STORAGE_KEY_PREFIX) : 0),
  );
  return Number.isFinite(value) ? value : 0;
}
