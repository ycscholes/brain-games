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

// Each row lists the column count and initial lights in row-major order.
// The tests exhaust every possible first-row press pattern to certify each target.
const BOARDS = [
  [3, "110100000"],
  [3, "1001100001"],
  [3, "10110001100"],
  [3, "110101001001"],
  [4, "0001101100111"],
  [4, "00011110110011"],
  [4, "101111101101000"],
  [3, "0001111010111101"],
  [4, "11011110001110110"],
  [4, "011111011111010010"],
  [4, "1111011000111100111"],
  [4, "10111110110111101010"],
  [5, "101110111111010110100"],
  [5, "0111110010101111101110"],
  [5, "00111110111110110101101"],
  [5, "110010101111110110101011"],
  [4, "0100011111101011011111011"],
  [5, "11100001011101011111110110"],
  [5, "000100111111110011011111110"],
  [5, "1110011111101001101001011111"],
  [5, "11110111000110111101001011101"],
  [5, "101111010110101110101111001011"],
  [6, "1110111101010001010001111111110"],
  [6, "11100001100111111110101011010111"],
  [8, "100011011110110011110101111010111"],
  [6, "1111010101011110011010111010010111"],
  [6, "10010111101110011111101111101101000"],
  [6, "111111111001000001001111100011111111"],
  [8, "1110110101110110110011011111110110001"],
  [6, "10111101101001011001001101111110111111"],
] as const;

const TIER_DEFINITIONS = [
  { label: "初级", difficulty: "normal" },
  { label: "中级", difficulty: "hard" },
  { label: "高级", difficulty: "hard" },
] as const;

const LEVELS_PER_TIER = 10;

export const FLIP_LIGHTS_LEVELS = BOARDS.map(([columns, board], index) => ({
  id: index + 1,
  tierIndex: Math.floor(index / LEVELS_PER_TIER),
  number: (index % LEVELS_PER_TIER) + 1,
  columns,
  board,
  target: index + 1,
}));

export const FLIP_LIGHTS_TIERS = TIER_DEFINITIONS.map((tier, index) => ({
  ...tier,
  levels: FLIP_LIGHTS_LEVELS.slice(index * LEVELS_PER_TIER, (index + 1) * LEVELS_PER_TIER),
}));

export function getFlipLightsLevel(id: number) {
  return FLIP_LIGHTS_LEVELS[id - 1];
}

export function scoreRound(moves: number, target: number) {
  return Math.max(10, 50 - Math.max(0, moves - target) * 3);
}
