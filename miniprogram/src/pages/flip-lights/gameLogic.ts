export function flip(board: string, columns: number, cell: number) {
  const column = cell % columns;
  const cells = board.split("");
  const neighbors = [cell, cell - columns, cell + columns];
  if (column > 0) neighbors.push(cell - 1);
  if (column < columns - 1) neighbors.push(cell + 1);
  for (const index of neighbors) {
    if (index >= 0 && index < cells.length) {
      cells[index] = cells[index] === "1" ? "0" : "1";
    }
  }
  return cells.join("");
}

// Initial lights are stored in row-major order. The tests certify the shortest solution.
const BOARDS = [
  ["110100000", 1],
  ["010111010", 1],
  ["110000110", 2],
  ["001110010", 2],
  ["101001110", 3],
  ["110100101", 3],
  ["101010011", 4],
  ["000111001", 4],
  ["010010000", 5],
  ["111110101", 5],
  ["1110101000010000", 3],
  ["1100100010101011", 3],
  ["1100000010010101", 4],
  ["1000011000101001", 4],
  ["1111110101001111", 5],
  ["1001111101000001", 5],
  ["1101011110010111", 6],
  ["0110111101101001", 6],
  ["0010100110101111", 7],
  ["0111110010111011", 7],
  ["1010000010111011101110001", 5],
  ["0100101011101000101001111", 6],
  ["1001011000000110100011011", 6],
  ["1011010001001011111010011", 7],
  ["1101111101100111001011001", 8],
  ["0000110101010010001000010", 8],
  ["1011101011010111111101001", 9],
  ["1101100001101111100010100", 10],
  ["1001101100101000000100111", 11],
  ["1010101000111100010111010", 12],
  ["100110110", 5],
  ["010111111", 5],
  ["110101010", 5],
  ["100111011", 5],
  ["001000100", 6],
  ["101101111", 6],
  ["100010000", 6],
  ["011101001", 6],
  ["111100100", 7],
  ["101001001", 7],
  ["0011011111101100", 6],
  ["0000111111110000", 6],
  ["1001000101000010", 6],
  ["0100010101010100", 6],
  ["0110110111111110", 6],
  ["0000111010111011", 6],
  ["0101001110000010", 6],
  ["0001110001011000", 6],
  ["1001000101100101", 7],
  ["1011011011001001", 7],
  ["0000010001100001011101100", 12],
  ["1000001110001100111100000", 12],
  ["0010001111100010010111111", 12],
  ["1100011100111100011110111", 12],
  ["1001100001010100111000101", 12],
  ["1100111001001011011001010", 12],
  ["1101011110011111011001110", 12],
  ["0110011001011101100001000", 12],
  ["1011111111011110101101110", 12],
  ["0010101111000000001000101", 12],
] as const;

const TIER_DEFINITIONS = [
  { label: "初级", columns: 3, difficulty: "normal" },
  { label: "中级", columns: 4, difficulty: "hard" },
  { label: "高级", columns: 5, difficulty: "hard" },
] as const;

// Keep IDs 1–30 stable for saved runs and personal records.
export const FLIP_LIGHTS_LEVELS = BOARDS.map(([board, target], index) => {
  const tierIndex = Math.floor((index % 30) / 10);
  return {
    id: index + 1,
    tierIndex,
    number: (index % 10) + 1 + (index >= 30 ? 10 : 0),
    columns: TIER_DEFINITIONS[tierIndex].columns,
    board,
    target,
  };
});
export const FLIP_LIGHTS_TIERS = TIER_DEFINITIONS.map((tier, index) => ({
  ...tier,
  levels: FLIP_LIGHTS_LEVELS.filter((level) => level.tierIndex === index),
}));
export function getFlipLightsLevel(id: number) {
  return FLIP_LIGHTS_LEVELS[id - 1];
}

export function scoreRound(moves: number, target: number) {
  return Math.max(10, 50 - Math.max(0, moves - target) * 3);
}

// After choosing the first row, only the switch directly below each remaining
// light can clear it without disturbing an earlier row. At most 32 first rows.
export function shortestSolution(board: string, columns: number) {
  let best: number[] | undefined;
  for (let mask = 0; mask < 2 ** columns; mask++) {
    let state = board;
    const path: number[] = [];
    for (let cell = 0; cell < state.length; cell++) {
      const press = cell < columns ? mask & (1 << cell) : state[cell - columns] === "1";
      if (press) {
        path.push(cell);
        state = flip(state, columns, cell);
      }
    }
    if (!state.includes("1") && (!best || path.length < best.length)) best = path;
  }
  return best;
}

export function localDay(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

export function dailyLights(tierIndex: number, day: number) {
  const { columns, levels } = FLIP_LIGHTS_TIERS[tierIndex];
  let seed = Math.imul(day + 1, 2654435761) + columns;
  const size = columns * columns;
  // Start from darkness so every board is reachable. Reject short alternate solutions.
  for (let attempt = 0; attempt < 64; attempt++) {
    let board = "0".repeat(size);
    for (let cell = 0; cell < size; cell++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      if (seed < 0x80000000) board = flip(board, columns, cell);
    }
    const target = shortestSolution(board, columns)?.length ?? 0;
    if (target >= [3, 5, 8][tierIndex] && !levels.some((level) => level.board === board))
      return { day, board, target };
  }
  const fallback = levels[levels.length - 1];
  return { day, board: fallback.board, target: fallback.target };
}
