import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ALL_GAME_ITEMS, HOME_GAME_ITEMS } from "../../src/config/gameCatalog";

const root = resolve(process.cwd(), "src/pages");

const MIGRATED_GAME_IDS = [
  "mental-math",
  "twenty-four",
  "digit-span",
  "rock-paper-scissors",
  "memory-challenge",
  "bird-count",
  "hidato",
  "tents-camp",
  "loop-line",
  "netwalk",
  "pattern-completion",
  "multiple-object-tracking",
] as const;

const CONFIG_INHERITED_GAME_IDS = [
  "mental-math",
  "twenty-four",
  "digit-span",
  "rock-paper-scissors",
  "memory-challenge",
  "bird-count",
  "hidato",
  "netwalk",
  "pattern-completion",
  "multiple-object-tracking",
] as const;

describe("home game three-page route contract", () => {
  test("removes the obsolete visible back component after migrating native back handling", () => {
    expect(existsSync(resolve(process.cwd(), "src/components/game-route/GameRouteBack.tsx"))).toBe(
      false,
    );
  });

  test("unregisters removed and hidden pages but keeps the word game source", () => {
    const config = readFileSync(resolve(process.cwd(), "src/app.config.ts"), "utf8");
    for (const id of ["music-theory", "sumplete-grid", "pattern-completion", "spatial-rotation", "color-trap"]) {
      expect(config).not.toContain(`pages/${id}/`);
    }
    for (const route of ["index", "play", "result"]) {
      for (const id of ["number-order", "rock-paper-scissors", "netwalk", "loop-line", "tents-camp"]) {
        expect(config).toContain(`pages/${id}/${route}`);
        expect(existsSync(resolve(root, id, route + ".tsx"))).toBe(true);
      }
    }
    const start = readFileSync(resolve(root, "digit-span/index.tsx"), "utf8");
    expect(start).toContain("createNumberOrderRun");
    expect(start).toContain("createDigitSpanRun");
    expect(config).not.toContain("pages/word-scramble/");
    expect(existsSync(resolve(root, "word-scramble/index.tsx"))).toBe(true);
  });

  test("registers index, play, and result for every ordinary home game", () => {
    const pageConfig = readFileSync(resolve(process.cwd(), "src/app.config.ts"), "utf8");

    for (const game of HOME_GAME_ITEMS) {
      expect(existsSync(resolve(root, game.id, "index.tsx"))).toBe(true);
      expect(existsSync(resolve(root, game.id, "play.tsx"))).toBe(true);
      expect(existsSync(resolve(root, game.id, "result.tsx"))).toBe(true);
      expect(existsSync(resolve(root, game.id, "run.ts"))).toBe(true);
      expect(pageConfig).toContain(`pages/${game.id}/index`);
      expect(pageConfig).toContain(`pages/${game.id}/play`);
      expect(pageConfig).toContain(`pages/${game.id}/result`);

      const playSource = readFileSync(resolve(root, game.id, "play.tsx"), "utf8");
      const resultSource = readFileSync(resolve(root, game.id, "result.tsx"), "utf8");
      const runSource = readFileSync(resolve(root, game.id, "run.ts"), "utf8");
      if (game.id === "traffic-escape") {
        expect(playSource).toContain("abandonTrafficEscapeRun");
        expect(playSource).toContain('redirectTo({ url: "/pages/traffic-escape/index" })');
      } else if (MIGRATED_GAME_IDS.includes(game.id as (typeof MIGRATED_GAME_IDS)[number])) {
        expect(playSource).not.toContain("GameRouteBack");
        expect(playSource).toContain("useUnload");
        expect(playSource).toContain('routeRun.status !== "active"');
        expect(playSource).toContain(`redirectTo({ url: "/pages/${game.id}/index" })`);
      }
      const resultOwnsSticker = resultSource.includes("<StickerShareButton");
      const resultDelegatesToPanel =
        resultSource.includes("ResultPanel") || resultSource.includes("FarmCountResult");
      expect(resultOwnsSticker || resultDelegatesToPanel).toBe(true);
      expect(resultSource).toContain("replaceWithGamePlay");
      expect(resultSource).toContain("create");
      expect(runSource).toContain("settleGameRun");
      expect(runSource).toContain("abandonGameRun");

      if (game.id === "mental-math") {
        expect(resultSource).toContain("isGauntlet={false}");
      } else if (MIGRATED_GAME_IDS.includes(game.id as (typeof MIGRATED_GAME_IDS)[number])) {
        expect(resultSource).toContain("isGauntletPreset");
      }
    }
  });

  test.each(ALL_GAME_ITEMS)("uses shared entry and result surfaces for $id", ({ id }) => {
    const source = (route: string, panel: string) => {
      const page = readFileSync(resolve(root, id, route + ".tsx"), "utf8");
      const delegated = page.match(
        new RegExp('from "(\\./components/\\w*' + panel + '(?:Panel)?)"'),
      );
      if (delegated) {
        const component = delegated[1].split("/").pop();
        expect(page).toContain("<" + component);
        return readFileSync(resolve(root, id, delegated[1] + ".tsx"), "utf8");
      }
      return page;
    };
    const start = source("index", "Start");
    const result = source(id === "game-gauntlet" ? "index" : "result", "Result");
    expect(start).toContain("<TrainingStart");
    expect(start).toContain(`gameId="${id}"`);
    expect(start).toContain("onStart=");
    expect(result).toContain("<TrainingResult");
    expect(result).toContain(`gameId="${id}"`);
    expect(result).toContain("onRestart=");
    expect(result).toContain("points=");
    if (id !== "game-gauntlet") {
      expect(result).toContain("<StickerShareButton");
      expect(result).toContain(`pagePath="pages/${id}/index"`);
      expect(result).not.toContain('import "./index.scss"');
      expect(result).not.toMatch(/settleGame\(|addPointsToPet\(/);
    }
  });

  test("keeps shared result styling separate from play selectors and all return controls available", () => {
    const component = readFileSync(resolve(root, "../components/TrainingSurface.tsx"), "utf8");
    const styles = readFileSync(resolve(root, "../components/TrainingSurface.scss"), "utf8");
    expect(component).toContain("goBackToGameStart(gameId)");
    expect(component).toContain('url: "/pages/index/index"');
    expect(styles).toContain(".training-score");
    expect(styles).not.toMatch(/^\.(result-card|primary-button|start-screen)\s*\{/m);
  });

  test("inherits the original page config on result routes only where the index had one", () => {
    for (const gameId of CONFIG_INHERITED_GAME_IDS) {
      const indexConfigPath = resolve(root, gameId, "index.config.ts");
      const resultConfigPath = resolve(root, gameId, "result.config.ts");
      expect(existsSync(resultConfigPath)).toBe(true);
      expect(readFileSync(resultConfigPath, "utf8")).toBe(readFileSync(indexConfigPath, "utf8"));
    }

    expect(existsSync(resolve(root, "tents-camp", "result.config.ts"))).toBe(false);
    expect(existsSync(resolve(root, "loop-line", "result.config.ts"))).toBe(false);
  });

  test("keeps every home catalog entry pointed at its start page", () => {
    for (const game of HOME_GAME_ITEMS) {
      expect(game.url).toBe(`/pages/${game.id}/index`);
    }
  });
});
