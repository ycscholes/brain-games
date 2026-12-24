import { advanceTracking, getBoardSize } from "../../src/pages/multiple-object-tracking/gameLogic";

test("tracking reproduces the same collisions at different refresh rates and on resume", () => {
  const size = getBoardSize(375);
  const initial = {
    steps: 0,
    circles: [
      { id: 1, x: 50, y: 80, vx: 2, vy: 1, isTarget: true },
      { id: 2, x: 200, y: 80, vx: -2, vy: 1, isTarget: false },
    ],
  };
  const expected = advanceTracking(initial, size, 5500);
  expect(expected.steps).toBe(330);
  for (const fps of [15, 30, 60, 120]) {
    let frame = initial;
    for (let i = 1; i < fps * 5.5; i++) {
      frame = advanceTracking(frame, size, (i * 1000) / fps);
    }
    expect(advanceTracking(frame, size, 5500)).toEqual(expected);
  }
});
