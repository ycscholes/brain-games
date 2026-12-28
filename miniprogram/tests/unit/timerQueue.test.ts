import { createGameClock } from "../../src/utils/gameClock";

test("clears every pending callback and forgets cleared timers", () => {
  jest.useFakeTimers();
  const callback = jest.fn();
  const queue = createGameClock();
  queue.schedule(callback, 100);
  queue.schedule(callback, 200);
  queue.clear();
  jest.advanceTimersByTime(200);
  expect(callback).not.toHaveBeenCalled();
  expect(queue.pendingCount()).toBe(0);
  jest.useRealTimers();
});

describe("page game clock", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(10000);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("animation pause events follow visibility transitions only while mounted", () => {
    const changed = jest.fn();
    const clock = createGameClock(changed);
    clock.resume();
    clock.pause();
    clock.pause();
    clock.resume();
    clock.dispose();
    clock.pause();
    expect(changed.mock.calls).toEqual([[true], [false]]);
    expect(clock.isDisposed()).toBe(true);
  });

  test("freezes elapsed time and preserves the remaining delay through repeated hides", () => {
    const clock = createGameClock();
    const tick = jest.fn();
    const reveal = jest.fn();
    const id = clock.repeat(tick, 1000);
    clock.schedule(reveal, 1200);
    jest.advanceTimersByTime(650);
    clock.pause();
    jest.advanceTimersByTime(500);
    clock.pause();
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(60000);
    expect(clock.now()).toBe(10650);
    clock.resume();
    clock.resume();
    jest.advanceTimersByTime(349);
    expect(tick).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(tick).toHaveBeenCalledTimes(1);
    clock.pause();
    jest.advanceTimersByTime(5000);
    clock.resume();
    jest.advanceTimersByTime(200);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(clock.now()).toBe(11200);
    clock.cancel(id);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("jobs queued while hidden and a cancelled advance cannot run after unload", () => {
    const clock = createGameClock();
    const callback = jest.fn();
    const id = clock.schedule(callback, 10);
    clock.pause();
    clock.cancel(id);
    clock.frame(callback);
    clock.schedule(callback, 40);
    expect(jest.getTimerCount()).toBe(0);
    clock.resume();
    jest.advanceTimersByTime(12);
    clock.dispose();
    clock.resume();
    clock.schedule(callback, 1);
    jest.advanceTimersByTime(300);
    expect(callback).not.toHaveBeenCalled();
    expect(clock.pendingCount()).toBe(0);
  });

  test("resumed tracking ignores stale native frames and stops a self-scheduling loop", () => {
    const previous = [global.requestAnimationFrame, global.cancelAnimationFrame] as const;
    const callbacks: FrameRequestCallback[] = [];
    global.requestAnimationFrame = (cb) => callbacks.push(cb);
    global.cancelAnimationFrame = jest.fn();
    try {
      const clock = createGameClock();
      const animate = jest.fn(() => {
        clock.frame(animate);
      });
      clock.frame(animate);
      clock.pause();
      expect(global.cancelAnimationFrame).toHaveBeenCalledWith(1);
      clock.resume();
      callbacks[0](0);
      callbacks[1](1);
      expect(animate).toHaveBeenCalledTimes(1);
      clock.dispose();
      callbacks[2](2);
      expect(animate).toHaveBeenCalledTimes(1);
    } finally {
      [global.requestAnimationFrame, global.cancelAnimationFrame] = previous;
    }
  });
});
