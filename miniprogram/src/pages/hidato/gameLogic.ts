import type { TrainingDifficulty } from "../../utils/trainingStorage";

export type HidatoDifficulty = TrainingDifficulty;

export interface HidatoConfig {
  rows: number;
  cols: number;
  hiddenMin: number;
  hiddenMax: number;
  anchorEvery: number;
  bonusTimeSeconds: number;
}

export interface HidatoCell {
  id: string;
  row: number;
  col: number;
  value: number;
  given: boolean;
}

export interface HidatoPuzzle {
  id: string;
  difficulty: HidatoDifficulty;
  rows: number;
  cols: number;
  total: number;
  cells: HidatoCell[];
  path: HidatoCell[];
  givenValues: number[];
  reasoning?: { branches: number; chains: number };
}

export interface HidatoClickState {
  nextValue: number;
  clickedValues: number[];
  mistakeCount: number;
  hintCount: number;
}

export interface HidatoClickResult {
  state: HidatoClickState;
  correct: boolean;
  completed: boolean;
}

export interface HidatoLineSegment {
  fromValue: number;
  toValue: number;
  left: number;
  top: number;
  width: number;
  angle: number;
}

export interface HidatoBoardBounds {
  width: number;
  height: number;
}

export interface HidatoScoreInput {
  difficulty: HidatoDifficulty;
  completed: boolean;
  elapsedSeconds: number;
  mistakeCount: number;
  hintCount: number;
}

type Position = {
  row: number;
  col: number;
};

export const HIDATO_CONFIG: Record<HidatoDifficulty, HidatoConfig> = {
  normal: {
    rows: 8,
    cols: 5,
    hiddenMin: 0.4,
    hiddenMax: 0.4,
    anchorEvery: 3,
    bonusTimeSeconds: 210,
  },
  hard: {
    rows: 10,
    cols: 6,
    hiddenMin: 0.4,
    hiddenMax: 0.5,
    anchorEvery: 4,
    bonusTimeSeconds: 270,
  },
};

const MAX_RANDOM_PATH_ATTEMPTS = 80;
const MAX_RANDOM_WALK_RESTARTS = 24;

function cellId(row: number, col: number) {
  return `r${row}c${col}`;
}

function randomInt(maxExclusive: number) {
  return Math.floor(Math.random() * maxExclusive);
}

function shuffle<T>(items: T[]) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const randomIndex = randomInt(index + 1);
    [next[index], next[randomIndex]] = [next[randomIndex], next[index]];
  }
  return next;
}

export function areHidatoNeighbors(
  a: Pick<HidatoCell, "row" | "col">,
  b: Pick<HidatoCell, "row" | "col">,
) {
  const rowDelta = Math.abs(a.row - b.row);
  const colDelta = Math.abs(a.col - b.col);
  return rowDelta <= 1 && colDelta <= 1 && rowDelta + colDelta > 0;
}

function inBounds(position: Position, rows: number, cols: number) {
  return position.row >= 0 && position.row < rows && position.col >= 0 && position.col < cols;
}

function getNeighborPositions(position: Position, rows: number, cols: number) {
  const neighbors: Position[] = [];

  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let colOffset = -1; colOffset <= 1; colOffset += 1) {
      if (rowOffset === 0 && colOffset === 0) continue;
      const next = {
        row: position.row + rowOffset,
        col: position.col + colOffset,
      };
      if (inBounds(next, rows, cols)) {
        neighbors.push(next);
      }
    }
  }

  return neighbors;
}

function createSerpentinePath(rows: number, cols: number) {
  const path: Position[] = [];
  const useRows = Math.random() < 0.5;

  if (useRows) {
    const topToBottom = Math.random() < 0.5;
    const leftToRightFirst = Math.random() < 0.5;
    const rowIndexes = Array.from({ length: rows }, (_, index) =>
      topToBottom ? index : rows - 1 - index,
    );

    rowIndexes.forEach((row, rowOrder) => {
      const leftToRight = rowOrder % 2 === 0 ? leftToRightFirst : !leftToRightFirst;
      const colIndexes = Array.from({ length: cols }, (_, index) =>
        leftToRight ? index : cols - 1 - index,
      );
      colIndexes.forEach((col) => {
        path.push({ row, col });
      });
    });
  } else {
    const leftToRight = Math.random() < 0.5;
    const topToBottomFirst = Math.random() < 0.5;
    const colIndexes = Array.from({ length: cols }, (_, index) =>
      leftToRight ? index : cols - 1 - index,
    );

    colIndexes.forEach((col, colOrder) => {
      const topToBottom = colOrder % 2 === 0 ? topToBottomFirst : !topToBottomFirst;
      const rowIndexes = Array.from({ length: rows }, (_, index) =>
        topToBottom ? index : rows - 1 - index,
      );
      rowIndexes.forEach((row) => {
        path.push({ row, col });
      });
    });
  }

  return path;
}

function createRandomHamiltonianPath(rows: number, cols: number): Position[] {
  const total = rows * cols;

  for (let attempt = 0; attempt < MAX_RANDOM_PATH_ATTEMPTS; attempt += 1) {
    const start = { row: randomInt(rows), col: randomInt(cols) };
    const path: Position[] = [start];
    const visited = new Set([cellId(start.row, start.col)]);

    function onwardDegree(position: Position) {
      return getNeighborPositions(position, rows, cols).filter(
        (neighbor) => !visited.has(cellId(neighbor.row, neighbor.col)),
      ).length;
    }

    let restarted = false;

    while (path.length < total) {
      const current = path[path.length - 1];
      const candidates = shuffle(getNeighborPositions(current, rows, cols))
        .filter((neighbor) => !visited.has(cellId(neighbor.row, neighbor.col)))
        .sort((a, b) => onwardDegree(a) - onwardDegree(b));

      if (candidates.length === 0) {
        restarted = true;
        break;
      }

      const lowestDegree = onwardDegree(candidates[0]);
      const bestCandidates = candidates.filter(
        (candidate) => onwardDegree(candidate) === lowestDegree,
      );
      const next = bestCandidates[randomInt(bestCandidates.length)];
      visited.add(cellId(next.row, next.col));
      path.push(next);
    }

    if (!restarted && path.length === total) {
      return path;
    }
  }

  for (let restart = 0; restart < MAX_RANDOM_WALK_RESTARTS; restart += 1) {
    const start = { row: randomInt(rows), col: randomInt(cols) };
    const path: Position[] = [start];
    const visited = new Set([cellId(start.row, start.col)]);

    while (path.length < total) {
      const current = path[path.length - 1];
      const candidates = shuffle(getNeighborPositions(current, rows, cols)).filter(
        (neighbor) => !visited.has(cellId(neighbor.row, neighbor.col)),
      );

      if (candidates.length === 0) break;

      const next = candidates[0];
      visited.add(cellId(next.row, next.col));
      path.push(next);
    }

    if (path.length === total) {
      return path;
    }
  }

  return createSerpentinePath(rows, cols);
}

function valueToCellMap(cells: HidatoCell[]) {
  return new Map(cells.map((cell) => [cell.value, cell]));
}

// Enumerate every path between two consecutive anchors, including cells
// originally assigned to other gaps. Combine disjoint paths across all gaps.
export function hasUniqueHidatoSolution(
  path: HidatoCell[],
  givenValues: number[],
  analysis?: { branches: number; chains: number },
) {
  const visible = new Set(givenValues);
  const hidden = path.filter((cell) => !visible.has(cell.value));
  if (hidden.length > 30 || !visible.has(1) || !visible.has(path.length)) return false;
  const groups: number[][] = [];
  const anchors = [...visible].sort((a, b) => a - b);
  for (let index = 1; index < anchors.length; index++) {
    const from = anchors[index - 1],
      to = anchors[index];
    if (to - from > 4) return false;
    const end = path[to - 1];
    const choices: number[] = [];
    function walk(cell: HidatoCell, left: number, mask: number) {
      if (left === 1) {
        if (areHidatoNeighbors(cell, end)) choices.push(mask);
        return;
      }
      for (let i = 0; i < hidden.length; i++) {
        const other = hidden[i];
        if (mask & (1 << i) || !areHidatoNeighbors(cell, other)) continue;
        if (Math.max(Math.abs(other.row - end.row), Math.abs(other.col - end.col)) >= left)
          continue;
        walk(other, left - 1, mask | (1 << i));
      }
    }
    walk(path[from - 1], to - from, 0);
    if (!choices.length) return false;
    if (to - from > 1) groups.push(choices);
    if (analysis) {
      if (choices.length > 1) analysis.branches++;
      if (to - from >= 3) analysis.chains++;
    }
  }
  groups.sort((a, b) => a.length - b.length);
  let solutions = 0,
    budget = 5000;
  function visit(index: number, used: number) {
    if (index === groups.length) {
      solutions++;
      return;
    }
    for (const candidate of groups[index]) {
      if (solutions > 1 || --budget < 0) return;
      if (!(candidate & used)) visit(index + 1, used | candidate);
    }
  }
  visit(0, 0);
  return solutions === 1 && budget >= 0;
}

function createGivenValues(config: HidatoConfig, cells: HidatoCell[]) {
  const total = cells.length;
  const hiddenCount = Math.floor(
    total * (config.hiddenMin + Math.random() * (config.hiddenMax - config.hiddenMin)),
  );
  const given = new Set(cells.map((cell) => cell.value));
  for (const value of shuffle(cells.map((cell) => cell.value))) {
    if (value === 1 || value === total || (value - 1) % config.anchorEvery === 0) continue;
    given.delete(value);
    if (!hasUniqueHidatoSolution(cells, [...given])) given.add(value);
    if (total - given.size === hiddenCount) break;
  }
  return [...given].sort((a, b) => a - b);
}

export function createHidatoPuzzle(difficulty: HidatoDifficulty): HidatoPuzzle {
  const config = HIDATO_CONFIG[difficulty];
  const total = config.rows * config.cols;
  const pathPositions = createRandomHamiltonianPath(config.rows, config.cols);
  const baseCells = pathPositions.map((position, index) => ({
    id: cellId(position.row, position.col),
    row: position.row,
    col: position.col,
    value: index + 1,
    given: false,
  }));
  // Prefer anchors that require reasoning across gaps. Keep normal routes readable.
  let best = -Infinity;
  let givenValues: number[] = [];
  let reasoning = { branches: 0, chains: 0 };
  for (let trial = 0; trial < 6; trial++) {
    const candidate = createGivenValues(config, baseCells);
    const metrics = { branches: 0, chains: 0 };
    if (!hasUniqueHidatoSolution(baseCells, candidate, metrics)) continue;
    const shortfall = Math.max(0, Math.ceil(total * config.hiddenMin) - (total - candidate.length));
    const target = difficulty === "hard" ? 9 : 4;
    const score = -100 * shortfall - 4 * Math.abs(target - metrics.branches) + metrics.chains;
    if (score > best) {
      best = score;
      givenValues = candidate;
      reasoning = metrics;
    }
  }
  const givenValueSet = new Set(givenValues);
  const cells = baseCells
    .map((cell) => ({
      ...cell,
      given: givenValueSet.has(cell.value),
    }))
    .sort((a, b) => (a.row === b.row ? a.col - b.col : a.row - b.row));

  return {
    id: `hidato-${difficulty}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    difficulty,
    rows: config.rows,
    cols: config.cols,
    total,
    cells,
    path: [...cells].sort((a, b) => a.value - b.value),
    givenValues,
    reasoning,
  };
}

export function createInitialClickState(): HidatoClickState {
  return {
    nextValue: 1,
    clickedValues: [],
    mistakeCount: 0,
    hintCount: 0,
  };
}

export function applyHidatoCellClick(
  state: HidatoClickState,
  cell: Pick<HidatoCell, "value">,
  total: number,
): HidatoClickResult {
  if (cell.value !== state.nextValue) {
    return {
      state: {
        ...state,
        mistakeCount: state.mistakeCount + 1,
      },
      correct: false,
      completed: false,
    };
  }

  const clickedValues = [...state.clickedValues, cell.value];
  const nextValue = cell.value + 1;

  return {
    state: {
      ...state,
      clickedValues,
      nextValue,
    },
    correct: true,
    completed: clickedValues.length === total,
  };
}

export function linkGivenCells(puzzle: HidatoPuzzle, state: HidatoClickState) {
  let next = state;
  while (puzzle.path[next.nextValue - 1]?.given) {
    next = applyHidatoCellClick(next, puzzle.path[next.nextValue - 1], puzzle.total).state;
  }
  return next;
}

export function applyHidatoHint(
  state: HidatoClickState,
  highlighted: number | null = null,
): HidatoClickState {
  if (highlighted === state.nextValue) return state;
  return {
    ...state,
    hintCount: state.hintCount + 1,
  };
}

export function createHidatoLineSegments(
  puzzle: Pick<HidatoPuzzle, "path" | "rows" | "cols">,
  clickedValues: number[],
  bounds: HidatoBoardBounds = { width: 100, height: 100 },
) {
  const clickedSet = new Set(clickedValues);
  const byValue = valueToCellMap(puzzle.path);
  const segments: HidatoLineSegment[] = [];

  for (let value = 2; value <= clickedValues.length; value += 1) {
    if (!clickedSet.has(value - 1) || !clickedSet.has(value)) continue;
    const fromCell = byValue.get(value - 1);
    const toCell = byValue.get(value);
    if (!fromCell || !toCell) continue;

    const cellWidth = bounds.width / puzzle.cols;
    const cellHeight = bounds.height / puzzle.rows;
    const fromX = (fromCell.col + 0.5) * cellWidth;
    const fromY = (fromCell.row + 0.5) * cellHeight;
    const toX = (toCell.col + 0.5) * cellWidth;
    const toY = (toCell.row + 0.5) * cellHeight;
    const deltaX = toX - fromX;
    const deltaY = toY - fromY;

    segments.push({
      fromValue: value - 1,
      toValue: value,
      left: fromX,
      top: fromY,
      width: Math.sqrt(deltaX * deltaX + deltaY * deltaY),
      angle: (Math.atan2(deltaY, deltaX) * 180) / Math.PI,
    });
  }

  return segments;
}

export function validateHidatoPath(puzzle: Pick<HidatoPuzzle, "path" | "total">) {
  if (puzzle.path.length !== puzzle.total) return false;

  for (let index = 1; index < puzzle.path.length; index += 1) {
    if (puzzle.path[index].value !== index + 1) return false;
    if (!areHidatoNeighbors(puzzle.path[index - 1], puzzle.path[index])) return false;
  }

  return puzzle.path[0]?.value === 1;
}

export function getHidatoHiddenRatio(puzzle: Pick<HidatoPuzzle, "cells">) {
  const hiddenCount = puzzle.cells.filter((cell) => !cell.given).length;
  return hiddenCount / puzzle.cells.length;
}

export function scoreHidatoGame(input: HidatoScoreInput) {
  if (!input.completed) return 0;

  const config = HIDATO_CONFIG[input.difficulty];
  const baseScore = input.difficulty === "hard" ? 34 : 28;
  const speedBonus = Math.max(0, Math.round((config.bonusTimeSeconds - input.elapsedSeconds) / 30));
  const cleanBonus = Math.max(0, 8 - input.mistakeCount * 2 - input.hintCount * 3);
  const maxScore = input.difficulty === "hard" ? 50 : 40;

  return Math.max(1, Math.min(maxScore, baseScore + speedBonus + cleanBonus));
}
