import { shuffle } from "../../utils/shuffle";
import deck from "./deck.json";
import type { TrainingDifficulty } from "../../utils/trainingStorage";

export type TentsCampDifficulty = TrainingDifficulty;

export interface TentsCampCoord {
  row: number;
  col: number;
}

export interface TentsCampPuzzle {
  id: string;
  size: number;
  trees: TentsCampCoord[];
  tents: TentsCampCoord[];
  rowCounts: number[];
  colCounts: number[];
  timeLimitMs: number;
}

export interface TentsCampResult {
  correct: boolean;
  score: number;
  matchedTents: number;
}

export const TENTS_CAMP_TOTAL_PUZZLES = 4;

export function createPuzzle(
  id: string,
  size: number,
  treePairs: number[][],
  tentPairs: number[][],
  timeLimitMs: number,
): TentsCampPuzzle {
  const trees = treePairs.map(([row, col]) => ({ row, col }));
  const tents = tentPairs.map(([row, col]) => ({ row, col }));
  return {
    id,
    size,
    trees,
    tents,
    rowCounts: countByAxis(tents, size, "row"),
    colCounts: countByAxis(tents, size, "col"),
    timeLimitMs,
  };
}

function countByAxis(coords: TentsCampCoord[], size: number, axis: "row" | "col") {
  const counts = Array.from({ length: size }, () => 0);
  coords.forEach((coord) => {
    counts[coord[axis]] += 1;
  });
  return counts;
}

export function coordKey(coord: TentsCampCoord) {
  return `${coord.row}:${coord.col}`;
}

export function createTentsCampSession(difficulty: TentsCampDifficulty, indices?: number[]) {
  const size = difficulty === "hard" ? 7 : 6;
  const pairs = (values: number[]) => values.map((i) => [Math.floor(i / size), i % size]);
  const pool = deck[difficulty];
  const picks = indices ?? shuffle(pool.map((_, i) => i)).slice(0, TENTS_CAMP_TOTAL_PUZZLES);
  return picks.map((index) => {
    const [trees, tents] = pool[index];
    return createPuzzle(
      `camp-${difficulty}-${index}`,
      size,
      pairs(trees),
      pairs(tents),
      size === 6 ? 28000 : 24000,
    );
  });
}

export const campSize = (difficulty: TentsCampDifficulty) => deck[difficulty].length;

export function isTreeCell(puzzle: TentsCampPuzzle, coord: TentsCampCoord) {
  return puzzle.trees.some((tree) => tree.row === coord.row && tree.col === coord.col);
}

export function isTentSolutionCell(puzzle: TentsCampPuzzle, coord: TentsCampCoord) {
  return puzzle.tents.some((tent) => tent.row === coord.row && tent.col === coord.col);
}

export function countSelectedByAxis(
  selectedTents: TentsCampCoord[],
  size: number,
  axis: "row" | "col",
) {
  return countByAxis(selectedTents, size, axis);
}

export function campConflict(puzzle: TentsCampPuzzle, tents: TentsCampCoord[]) {
  for (const [i, tent] of tents.entries()) {
    if (
      !puzzle.trees.some(
        (tree) => Math.abs(tree.row - tent.row) + Math.abs(tree.col - tent.col) === 1,
      )
    )
      return "帐篷要紧靠树的上下左右";
    if (
      tents
        .slice(0, i)
        .some((other) => Math.abs(other.row - tent.row) <= 1 && Math.abs(other.col - tent.col) <= 1)
    )
      return "两顶帐篷不能挨着，包括斜角";
  }
  for (const axis of ["row", "col"] as const) {
    const counts = axis === "row" ? puzzle.rowCounts : puzzle.colCounts;
    const index = countByAxis(tents, puzzle.size, axis).findIndex((v, i) => v > counts[i]);
    if (index >= 0) return `第 ${index + 1} ${axis === "row" ? "行" : "列"}帐篷太多`;
  }
  if (tents.length === puzzle.trees.length && !validCamp(puzzle, tents))
    return "每棵树都要有独立的帐篷";
  return "";
}

function validCamp(puzzle: TentsCampPuzzle, tents: TentsCampCoord[]) {
  if (tents.length !== puzzle.trees.length) return false;
  for (const [i, tent] of tents.entries()) {
    if (
      ![tent.row, tent.col].every((n) => Number.isInteger(n) && n >= 0 && n < puzzle.size) ||
      isTreeCell(puzzle, tent)
    )
      return false;
    if (
      tents
        .slice(0, i)
        .some((other) => Math.abs(other.row - tent.row) <= 1 && Math.abs(other.col - tent.col) <= 1)
    )
      return false;
  }
  for (const axis of ["row", "col"] as const) {
    const expected = axis === "row" ? puzzle.rowCounts : puzzle.colCounts;
    if (countByAxis(tents, puzzle.size, axis).some((n, i) => n !== expected[i])) return false;
  }
  // A tent beside two trees can only serve one of them.
  function pair(index: number, available: TentsCampCoord[]): boolean {
    if (!available.length) return true;
    const tree = puzzle.trees[index];
    return available.some(
      ({ row, col }, i) =>
        Math.abs(tree.row - row) + Math.abs(tree.col - col) === 1 &&
        pair(
          index + 1,
          available.filter((_, j) => i !== j),
        ),
    );
  }
  return pair(0, tents);
}

export function scoreTentsCampPuzzle(input: {
  puzzle: TentsCampPuzzle;
  selectedTents: TentsCampCoord[];
  answerMs: number;
  currentCombo: number;
}): TentsCampResult {
  const solutionKeys = new Set(input.puzzle.tents.map(coordKey));
  const matchedTents = input.selectedTents.filter((coord) =>
    solutionKeys.has(coordKey(coord)),
  ).length;
  const correct = validCamp(input.puzzle, input.selectedTents);

  if (!correct) {
    return {
      correct,
      score: 0,
      matchedTents,
    };
  }

  const speedBonus =
    input.answerMs <= input.puzzle.timeLimitMs * 0.55
      ? 2
      : input.answerMs <= input.puzzle.timeLimitMs * 0.8
        ? 1
        : 0;
  const comboBonus = input.currentCombo >= 2 ? 1 : 0;
  return {
    correct,
    score: 7 + speedBonus + comboBonus,
    matchedTents: input.selectedTents.length,
  };
}

// Only reason from public clues and player marks, never inspect the answer.
export function campReason(p: TentsCampPuzzle, tents: TentsCampCoord[], excluded: string[]) {
  const conflict = campConflict(p, tents);
  if (conflict) return conflict;
  const rows = countByAxis(tents, p.size, "row"),
    cols = countByAxis(tents, p.size, "col");
  for (const tree of p.trees) {
    const neighbors = [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ].map(([r, c]) => ({ row: tree.row + r, col: tree.col + c }));
    if (tents.some((t) => neighbors.some((n) => coordKey(t) === coordKey(n)))) continue;
    const choices = neighbors.filter(
      (n) =>
        rows[n.row] < p.rowCounts[n.row] &&
        cols[n.col] < p.colCounts[n.col] &&
        !isTreeCell(p, n) &&
        !excluded.includes(p.id + "/" + coordKey(n)) &&
        !tents.some((t) => Math.max(Math.abs(t.row - n.row), Math.abs(t.col - n.col)) <= 1),
    );
    const label = "第" + (tree.row + 1) + "行第" + (tree.col + 1) + "列的树";
    if (!choices.length) return label + "无处扎营，检查排除和相邻帐篷";
    if (choices.length === 1) return label + "只剩一个位置，检查四邻";
  }
  return "先排除数字为 0 或已放满的行列";
}
