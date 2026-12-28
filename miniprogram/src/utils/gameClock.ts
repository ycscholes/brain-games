// Page-local time. Keep wall time for observation events and new run IDs.
type Task = {
  fire: () => void;
  due: number;
  repeat: number;
  frame: boolean;
  disarm?: () => void;
};

export function createGameClock(onPaused?: (paused: boolean) => void) {
  let pausedAt: number | undefined;
  let hiddenMs = 0;
  let nextId = 0;
  let disposed = false;
  const tasks = new Map<number, Task>();
  const now = () => (pausedAt ?? Date.now()) - hiddenMs;

  function arm(id: number, task: Task) {
    if (pausedAt !== undefined || disposed) return;
    const run = () => {
      // A native callback may already be queued when the page hides.
      if (task.disarm !== disarm || tasks.get(id) !== task) return;
      if (task.repeat) {
        // Stay on the original cadence without replaying missed ticks.
        const late = Math.max(0, now() - task.due);
        task.due += (1 + Math.floor(late / task.repeat)) * task.repeat;
        arm(id, task);
      } else {
        tasks.delete(id);
      }
      task.fire();
    };
    let disarm: () => void;
    if (
      task.frame &&
      typeof requestAnimationFrame === "function" &&
      typeof cancelAnimationFrame === "function"
    ) {
      const frame = requestAnimationFrame(run);
      disarm = () => cancelAnimationFrame(frame);
    } else {
      const timer = setTimeout(run, Math.max(0, task.due - now()));
      disarm = () => clearTimeout(timer);
    }
    task.disarm = disarm;
  }

  function add(fire: () => void, delay: number, repeat = 0, frame = false) {
    const id = ++nextId;
    if (!disposed) {
      const task = { fire, due: now() + Math.max(0, delay), repeat, frame };
      tasks.set(id, task);
      arm(id, task);
    }
    return id;
  }
  function cancel(id: number) {
    tasks.get(id)?.disarm?.();
    tasks.delete(id);
  }
  function clear() {
    tasks.forEach((task) => task.disarm?.());
    tasks.clear();
  }
  return {
    now,
    cancel,
    clear,
    schedule: (fire: () => void, delay: number) => add(fire, delay),
    repeat: (fire: () => void, period: number) => add(fire, period, period),
    frame: (fire: () => void) => add(fire, 16, 0, true),
    isDisposed: () => disposed,
    pendingCount: () => tasks.size,
    pause() {
      if (pausedAt !== undefined || disposed) return;
      pausedAt = Date.now();
      onPaused?.(true);
      tasks.forEach((task) => {
        task.disarm?.();
        task.disarm = undefined;
      });
    },
    resume() {
      if (pausedAt === undefined || disposed) return;
      hiddenMs += Date.now() - pausedAt;
      pausedAt = undefined;
      onPaused?.(false);
      tasks.forEach((task, id) => arm(id, task));
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
