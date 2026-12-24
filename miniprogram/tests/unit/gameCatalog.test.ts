import {
  ALL_GAME_ITEMS,
  GAUNTLET_CANDIDATE_GAMES,
  GAME_CATALOG,
  GAME_CATEGORIES,
  HOME_GAME_GROUPS,
  HOME_GAME_ITEMS,
  HOT_GAME_IDS,
  getGameCategoryClass,
  getGameById,
  GAME_TITLE_MAP,
  groupGames,
} from "../../src/config/gameCatalog";

describe("gameCatalog", () => {
  test("defines the requested home hot games only", () => {
    expect(HOT_GAME_IDS).toEqual([
      "mental-math",
      "digit-span",
      "twenty-four",
      "traffic-escape",
      "memory-challenge",
      "flip-lights",
    ]);
  });

  test("all games includes the requested games in category-first order and excludes retired entries", () => {
    const allGameIds = ALL_GAME_ITEMS.map((game) => game.id);

    expect(allGameIds).toHaveLength(14);
    expect(ALL_GAME_ITEMS.filter((g) => !HOME_GAME_ITEMS.includes(g)).map((g) => g.id))
      .toEqual(["hidato", "multiple-object-tracking", "rock-paper-scissors", "tents-camp", "loop-line", "game-gauntlet"]);
    expect(allGameIds).not.toContain("spatial-rotation");
    expect(allGameIds).not.toContain("triad-match");
    expect(allGameIds).toContain("hidato");
    expect(allGameIds).not.toContain("code-breaker");
    expect(allGameIds).not.toContain("inequality-grid");
    expect(allGameIds).toContain("tents-camp");
    expect(allGameIds).not.toContain("sumplete-grid");
    expect(allGameIds).toContain("traffic-escape");
    expect(allGameIds).toContain("netwalk");
    expect(allGameIds).toContain("loop-line");
    expect(allGameIds).not.toContain("music-theory");
    expect(allGameIds).not.toContain("word-scramble");
    expect(getGameById("word-scramble")).toBeNull();
    expect(getGameById("music-theory")).toBeNull();
    expect(GAME_TITLE_MAP["music-theory"]).toBe("音符小探险");
    expect(GAME_TITLE_MAP["word-scramble"]).toBe("词语拼盘");
    expect(allGameIds).toContain("game-gauntlet");
    expect(allGameIds).not.toContain("head-count");
    expect(allGameIds).not.toContain("dual-task");
    expect(allGameIds).not.toContain("signal-sprint");

    const idsFor = (category: string) => ALL_GAME_ITEMS
      .filter((game) => game.category === category)
      .map((game) => game.id);

    expect(idsFor("memory")).toEqual(["digit-span", "memory-challenge", "bird-count", "multiple-object-tracking", "rock-paper-scissors"]);
    expect(idsFor("reasoning")).toEqual(["traffic-escape", "flip-lights", "hidato", "tents-camp", "netwalk", "loop-line"]);
  });

  test("keeps eight distinct home games across three groups", () => {
    expect(HOME_GAME_GROUPS.map(group => group.gameIds)).toEqual([
      ["traffic-escape", "flip-lights", "netwalk"],
      ["memory-challenge", "bird-count", "digit-span"],
      ["mental-math", "twenty-four"],
    ]);
    expect(HOME_GAME_ITEMS.map(g=>g.id)).toEqual(HOME_GAME_GROUPS.flatMap(g=>g.gameIds));
    expect(HOME_GAME_ITEMS).toHaveLength(8);
  });

  test("gauntlet candidate pool includes playable single games only", () => {
    const candidateIds = GAUNTLET_CANDIDATE_GAMES.map((game) => game.id);

    expect(candidateIds).toHaveLength(8);
    expect(new Set(candidateIds).size).toBe(candidateIds.length);
    expect(candidateIds).not.toContain("triad-match");
    expect(candidateIds).toContain("hidato");
    expect(candidateIds).not.toContain("code-breaker");
    expect(candidateIds).not.toContain("inequality-grid");
    expect(candidateIds).not.toContain("tents-camp");
    for (const id of ["sumplete-grid", "pattern-completion", "color-trap", "number-order", "spatial-rotation"]) {
      expect(candidateIds).not.toContain(id);
    }
    expect(candidateIds).toContain("traffic-escape");
    expect(candidateIds).not.toContain("netwalk");
    expect(candidateIds).not.toContain("loop-line");
    expect(candidateIds).not.toContain("music-theory");
    expect(candidateIds).not.toContain("word-scramble");
    expect(candidateIds).not.toContain("game-gauntlet");
    expect(candidateIds).not.toContain("head-count");
    expect(candidateIds).not.toContain("dual-task");
    expect(candidateIds).not.toContain("signal-sprint");
  });

  test("groups games by core gameplay mode", () => {
    expect(GAME_CATEGORIES).toEqual([
      { id: "challenge", title: "综合挑战" },
      { id: "math", title: "计算与数理" },
      { id: "memory", title: "记忆与反应" },
      { id: "reasoning", title: "推理" },
    ]);

    const categories = new Map(GAME_CATALOG.map((game) => [game.id, game.category]));
    expect(categories.get("pattern-completion")).toBe("reasoning");
    expect(categories.get("sumplete-grid")).toBe("math");
    expect(categories.get("traffic-escape")).toBe("reasoning");
    expect(categories.get("netwalk")).toBe("reasoning");
    expect(categories.get("loop-line")).toBe("reasoning");
    expect(categories.get("game-gauntlet")).toBe("challenge");
  });

  test("maps every gameplay category to its shared styling class", () => {
    expect(GAME_CATEGORIES.map((category) => getGameCategoryClass(category.id))).toEqual([
      "game-category-challenge",
      "game-category-math",
      "game-category-memory",
      "game-category-reasoning",
    ]);
  });

  test("hot games carry double recommendation weight", () => {
    GAME_CATALOG.forEach((game) => {
      if (game.id === "game-gauntlet") return;
      expect(game.recommendationWeight).toBe(game.isHot ? 2 : 1);
    });
  });

  test("gauntlet mode weights count gameplay modes only", () => {
    const weights = new Map(GAME_CATALOG.map((game) => [game.id, game.gauntletModeWeight]));

    expect(weights.get("mental-math")).toBe(2);
    expect(weights.get("memory-challenge")).toBe(3);
    expect(weights.get("bird-count")).toBe(2);

    GAUNTLET_CANDIDATE_GAMES
      .filter((game) => !["mental-math", "memory-challenge", "bird-count"].includes(game.id))
      .forEach((game) => {
        expect(game.gauntletModeWeight).toBe(1);
      });
  });
});

test("catalog search combines topics, spacing and levels across the whole catalog", () => {
  const ids = (query: string) => groupGames(ALL_GAME_ITEMS, query).flatMap(group => group.games.map(game => game.id));
  expect(ids("  ")).toHaveLength(ALL_GAME_ITEMS.length);
  expect(ids("24点")).toEqual(["twenty-four"]);
  expect(ids("nback")).toEqual(["memory-challenge"]);
  expect(ids("记忆 轻松")).toEqual(["digit-span"]);
  for (const keyword of ["星链回响", "顺序记忆", "数字广度记忆"]) {
    expect(ids(keyword)).toEqual(["digit-span"]);
  }
  expect(getGameById("number-order")?.url).toBe("/pages/digit-span/index?mode=stars");
  expect(ids("词语拼盘")).toEqual([]);
  expect(groupGames(ALL_GAME_ITEMS, "识谱", "轻松")).toEqual([]);
  expect(ids("识谱")).toEqual([]);
});
