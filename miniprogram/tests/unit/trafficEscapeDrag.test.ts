import { createTrafficDrag } from "../../src/pages/traffic-escape/drag";

const start = { clientX: 100, clientY: 200 };
test("horizontal drag ignores vertical drift and clamps to the free lane", () => {
  const track = createTrafficDrag(true, start, 50, [-1, 1, 2]);
  expect(track({ clientX: 124, clientY: 310 }).delta).toBe(0);
  expect(track({ clientX: 75, clientY: 310 }).delta).toBe(-1);
  expect(track({ clientX: 350, clientY: 200 })).toEqual({ offset: 100, delta: 2, blocked: false });
  expect(track(start).delta).toBe(0);
});
test("vertical drag respects a blocked direction and snaps symmetrically", () => {
  const track = createTrafficDrag(false, start, 40, [-2, -1]);
  expect(track({ clientX: 5, clientY: 230 })).toEqual({ offset: 0, delta: 0, blocked: true });
  expect(track({ clientX: 5, clientY: 140 }).delta).toBe(-2);
  expect(track(start).blocked).toBe(false);
});

test("a touch before measurement keeps its origin until the board is ready", () => {
  let width = 0;
  const track = createTrafficDrag(true, start, () => width, [-1, 1, 2]);
  const point = { clientX: 178, clientY: 210 };
  expect(track(point)).toEqual({ delta: 0, offset: 0, blocked: false });
  width = 50;
  expect(track(point)).toEqual({ delta: 2, offset: 78, blocked: false });
});

test("queued drags determine free cells after the previous slide has been applied", () => {
  let width = 0;
  let free: number[] = [];
  const track = createTrafficDrag(
    true,
    start,
    () => width,
    () => free,
  );
  const point = { clientX: 200, clientY: 200 };
  expect(track(point).delta).toBe(0);
  free = [1, 2];
  width = 50;
  expect(track(point).delta).toBe(2);
});
