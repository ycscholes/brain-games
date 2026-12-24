import {
  ALL_GAME_ITEMS,
  GAME_CATEGORIES,
  GAME_GAUNTLET_ID,
  getTrainingEntryId,
} from "../../config/gameCatalog";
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
    recent
      .filter((r) => day(new Date(r.playedAt)) === today)
      .map((r) => getTrainingEntryId(r.gameId)),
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
  const categories = [...new Set(games.map((game) => game.category))];
  const completedAreas = new Set(stats.filter((row) => row.played).map((row) => row.game.category));
  const completed = completedAreas.size;
  const dateIndex = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000,
  );
  const picks = categories
    .filter((category) => !completedAreas.has(category))
    .map((category) => {
      const rows = stats.filter((row) => row.game.category === category);
      const offset = dateIndex % rows.length;
      // Stable sort keeps a daily rotation when training histories tie.
      return rows
        .slice(offset)
        .concat(rows.slice(0, offset))
        .sort((a, b) => b.repeat - a.repeat || b.ready - a.ready || a.sessions - b.sessions)[0];
    })
    .sort((a, b) => b.repeat - a.repeat || b.ready - a.ready || a.sessions - b.sessions)
    .map(({ game, repeat, ready, sessions }) => {
      const reason = repeat ? `${repeat} 道反复出错` : ready ? `${ready} 道待复习` : "";
      const progress = sessions ? `近 14 天 ${sessions} 局` : "近 14 天未练";
      return { game, reason: reason || progress };
    });
  const weekStart = day(now, -6);
  const activeDays = new Set(recent.map((r) => day(new Date(r.playedAt))));
  const thisWeek = [...activeDays].filter((d) => d >= weekStart).length;
  const previousWeek = activeDays.size - thisWeek;
  const growth =
    `近 7 天练了 ${thisWeek} 天` +
    (thisWeek > previousWeek && previousWeek > 0
      ? ` · 比前 7 天多 ${thisWeek - previousWeek} 天`
      : "");
  const ready = cards.filter((c) => isReviewableCard(c) && due(c, today)).length;
  return { areas, completed, picks, ready, growth, total: categories.length };
}
