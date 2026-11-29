export function flip(board: number, cell: number) {
  const column = cell % 3;
  let mask = 1 << cell;
  if (cell >= 3) mask |= 1 << (cell - 3);
  if (cell < 6) mask |= 1 << (cell + 3);
  if (column > 0) mask |= 1 << (cell - 1);
  if (column < 2) mask |= 1 << (cell + 1);
  return board ^ mask;
}

// Zero-based switch positions in row-major order. Applying each solution to an
// all-dark board gives the same fixed starting board on every replay.
const SOLUTIONS = [
  [4],
  [0, 8],
  [0, 4, 7],
  [1, 3, 4, 8],
  [0, 2, 4, 6, 8],
  [0, 1, 3, 4, 7, 8],
  [0, 1, 2, 4, 5, 6, 8],
  [0, 1, 2, 3, 5, 6, 7, 8],
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
];

export const FLIP_LIGHTS_LEVELS = SOLUTIONS.map((switches, index) => ({
  id: index + 1,
  board: switches.reduce(flip, 0),
  target: switches.length,
  difficulty: switches.length < 5 ? ("normal" as const) : ("hard" as const),
}));

export function getFlipLightsLevel(id: number) {
  return FLIP_LIGHTS_LEVELS[id - 1];
}

export function scoreRound(moves: number, target: number) {
  return Math.max(10, 50 - Math.max(0, moves - target) * 3);
}
