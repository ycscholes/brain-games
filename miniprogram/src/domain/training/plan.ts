import { ALL_GAME_ITEMS, GAME_CATEGORIES, GAME_GAUNTLET_ID, getTrainingEntryId } from "../../config/gameCatalog";
import type { TrainingRecord } from "./types";
import { isReviewableCard, type Card } from "./notebook";

const intervals = [1, 3, 7, 14];

// Local calendar days keep review dates stable across daylight saving changes.
export function day(date: Date, offset = 0) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function due(card: Card, today: string) {
  return !card.mastered && (!card.due || card.due <= today);
}
export function review(card: Card, passed: boolean, now = new Date()): Card {
  if (!passed) return { ...card, mastered: false, stage: 0, due: day(now) };
  if (!due(card, day(now))) return card;
  const stage = card.stage ?? 0;
  if (stage >= intervals.length) return { ...card, mastered: true, due: undefined };
  return { ...card, stage: stage + 1, due: day(now, intervals[stage]) };
}

export function dailyPlan(records: TrainingRecord[], cards: Card[], now = new Date()) {
  const today = day(now);
  const start = day(now, -13);
  const games = ALL_GAME_ITEMS.filter((g) => g.id !== GAME_GAUNTLET_ID);
  const recent = records.filter((r) => {
    const when = new Date(r.playedAt);
    return r.outcome === "completed" && when <= now && day(when) >= start;
  });
  const played = new Set(
    recent.filter((r) => day(new Date(r.playedAt)) === today).map((r) => getTrainingEntryId(r.gameId)),
  );
  const stats = games.map((game) => {
    const sessions = recent.filter((r) => getTrainingEntryId(r.gameId) === game.id);
    const pending = cards.filter((c) => getTrainingEntryId(c.gameId) === game.id && !c.mastered);
    const repeat = pending.filter((c) => c.count > 1).length;
    const ready = pending.filter((c) => due(c, today)).length;
    return {
      game,
      sessions: sessions.length,
      repeat,
      ready,
      open: pending.length,
      played: played.has(game.id),
    };
  });
  const areas = GAME_CATEGORIES.filter((a) => a.id !== "challenge")
    .map((area) => {
      const rows = stats.filter((s) => s.game.category === area.id);
      const focus = rows
        .filter((row) => row.open > 0)
        .sort((a, b) => b.repeat - a.repeat || b.ready - a.ready || b.open - a.open)[0];
      const total = (key: "sessions" | "repeat" | "ready" | "open") =>
        rows.reduce((n, r) => n + r[key], 0);
      return {
        ...area,
        focus: focus
          ? {
              id: focus.game.id,
              skill: focus.game.skill,
              title: focus.game.title,
              url: focus.game.url,
              open: focus.open,
              ready: focus.ready,
            }
          : undefined,
        sessions: total("sessions"),
        repeat: total("repeat"),
        ready: total("ready"),
        open: total("open"),
      };
    })
    .sort((a, b) => b.repeat - a.repeat || b.ready - a.ready || b.open - a.open);
  const completed = stats.filter((s) => s.played).length;
  const selected = stats.filter((s) => s.played).map((s) => s.game.category);
  const remaining = stats.filter((s) => !s.played);
  const picks: { game: (typeof games)[number]; reason: string }[] = [];
  // Rotate tied candidates daily, then prioritize recurring mistakes and variety.
  const offset =
    Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000) %
    games.length;
  const pool = remaining.slice(offset).concat(remaining.slice(0, offset));
  while (completed + picks.length < 2 && pool.length) {
    const priority = (s: (typeof pool)[number]) => Number(selected.includes(s.game.category));
    pool.sort(
      (a, b) =>
        priority(a) - priority(b) ||
        b.repeat - a.repeat ||
        b.ready - a.ready ||
        a.sessions - b.sessions,
    );
    const pick = pool.shift()!;
    selected.push(pick.game.category);
    const reason = pick.repeat
      ? `${pick.repeat} 道反复出错`
      : pick.ready
        ? `${pick.ready} 道待复习`
        : pick.sessions
          ? `近 14 天练了 ${pick.sessions} 次`
          : "近 14 天未练";
    picks.push({ game: pick.game, reason });
  }
  const ready = cards.filter((c) => isReviewableCard(c) && due(c, today)).length;
  return { areas, completed, picks, ready };
}
