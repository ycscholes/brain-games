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
  "1100010000000000000000000",
  "0001000110000010000100000",
  "1110011000010000100010000",
  "1111001111100001111110010",
  "0000000010011101111001101",
  "0110110111111101100111101",
  "1110100110100100101010100",
  "1000100001100110010111010",
  "1101010100110101110011111",
  "0001000100000101000111111",
  "100100111111110111100111100001110100",
  "101110000110110110001010110011000110",
  "100010010100110101011100011011001011",
  "000001010110001011010111001000101111",
  "011000110111001001000010111110000101",
  "110111011010100011110011001100010100",
  "001010010111110011001001000111101100",
  "101010110111011001111100101100011001",
  "011111011111100000110010001110111001",
  "101001011010111111001110100001100010",
  "0111000111011110111100111100110101100010000111010",
  "0000110011000010001001100001011110001001100100001",
  "1011110110001001001100111010000001010010110111110",
  "1101100010011010111111111011101000000110111111001",
  "0100000101101101000111011110101111001110001101000",
  "0010011101110010100000011011100000101001011111100",
  "0110010111111110100101100011001111001101100000100",
  "1100001011010010011111111000001010110100100001100",
  "0001110010111001110111111011101001010101011000010",
  "1011110101000001000001010010000010000001110111010",
] as const;

const TIER_DEFINITIONS = [
  { label: "初级", columns: 5, difficulty: "normal" },
  { label: "中级", columns: 6, difficulty: "hard" },
  { label: "高级", columns: 7, difficulty: "hard" },
] as const;

const LEVELS_PER_TIER = 10;

export const FLIP_LIGHTS_LEVELS = BOARDS.map((board, index) => ({
  id: index + 1,
  tierIndex: Math.floor(index / LEVELS_PER_TIER),
  number: (index % LEVELS_PER_TIER) + 1,
  columns: TIER_DEFINITIONS[Math.floor(index / LEVELS_PER_TIER)].columns,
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
