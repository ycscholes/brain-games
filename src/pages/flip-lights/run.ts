import Taro from "@tarojs/taro";
import { settleGame } from "../../services/gameSettlementService";
import {
  abandonGameRun,
  createGameRun,
  readGameRun,
  settleGameRun,
  updateGameRun,
  updateSettledGameRunResult,
} from "../../utils/gameFlowSession";
import { FLIP_LIGHTS_CLEARED_KEY } from "../../utils/trainingStorage";
import { FLIP_LIGHTS_LEVELS, flip, getFlipLightsLevel, scoreRound } from "./gameLogic";

const GAME_ID = "flip-lights";
const MODE = "cross-3x3";

interface RunPayload {
  levelId: number;
  board: number;
  moves: number;
  startedAt: number;
}

interface RunResult {
  moves: number;
  score: number;
  awardedPoints: number;
}

export function readFlipLightsCleared() {
  const value = Taro.getStorageSync(FLIP_LIGHTS_CLEARED_KEY);
  return Number.isInteger(value) && value >= 0 && value <= FLIP_LIGHTS_LEVELS.length
    ? Number(value)
    : 0;
}

export function createFlipLightsRun(levelId: number) {
  const level = getFlipLightsLevel(levelId);
  if (!level || level.id > readFlipLightsCleared() + 1) return null;
  return createGameRun<RunPayload>(GAME_ID, {
    levelId,
    board: level.board,
    moves: 0,
    startedAt: Date.now(),
  });
}

export function readFlipLightsRun(runId: string) {
  return readGameRun<RunPayload, RunResult>(GAME_ID, runId);
}

export function pressFlipLightsSwitch(runId: string, cell: number) {
  const run = readFlipLightsRun(runId);
  if (!run || run.status !== "active" || !Number.isInteger(cell) || cell < 0 || cell >= 9)
    return null;
  const level = getFlipLightsLevel(run.payload.levelId);
  if (!level) return null;

  const board = flip(run.payload.board, cell);
  const moves = run.payload.moves + 1;
  if (board) return updateGameRun<RunPayload>(GAME_ID, runId, { board, moves });

  const score = scoreRound(moves, level.target);
  const result = { moves, score, awardedPoints: 0 };
  const settled = settleGameRun<RunPayload, RunResult>(GAME_ID, runId, result);
  if (!settled) return null;

  const { awardedPoints } = settleGame({
    gameId: GAME_ID,
    difficulty: level.difficulty,
    mode: MODE,
    score,
    outcome: "completed",
    durationSeconds: elapsedSeconds(run.payload.startedAt),
  });
  if (level.id > readFlipLightsCleared()) Taro.setStorageSync(FLIP_LIGHTS_CLEARED_KEY, level.id);
  return (
    updateSettledGameRunResult<RunPayload, RunResult>(GAME_ID, runId, { awardedPoints }) ?? settled
  );
}

function elapsedSeconds(startedAt: number) {
  return Math.max(1, Math.round((Date.now() - startedAt) / 1000));
}

export function abandonFlipLightsRun(runId: string) {
  const run = abandonGameRun<RunPayload>(GAME_ID, runId);
  if (!run) return;
  const level = getFlipLightsLevel(run.payload.levelId);
  if (!level) return;
  settleGame({
    gameId: GAME_ID,
    difficulty: level.difficulty,
    mode: MODE,
    score: 0,
    outcome: "interrupted",
    durationSeconds: elapsedSeconds(run.payload.startedAt),
  });
}
