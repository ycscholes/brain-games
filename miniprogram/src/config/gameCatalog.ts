import type { TrainingGameId } from "../utils/trainingStorage";

export type GameCategoryId = "math" | "memory" | "reasoning" | "language" | "challenge";
export type GameLevel = "轻松" | "标准" | "进阶";

export interface GameCatalogItem {
  id: TrainingGameId;
  title: string;
  badge: string;
  cardClass: string;
  url: string;
  category: GameCategoryId;
  duration: string;
  skill: string;
  level: GameLevel;
  isHot: boolean;
  showInAllGames: boolean;
  canAppearInGauntlet: boolean;
  showBestScore: boolean;
  recommendationWeight: 1 | 2;
  gauntletModeWeight: number;
}

const CATEGORIES: Array<{ id: GameCategoryId; title: string }> = [
  { id: "challenge", title: "综合挑战" },
  { id: "math", title: "计算与数理" },
  { id: "memory", title: "记忆与反应" },
  { id: "reasoning", title: "推理" },
  { id: "language", title: "语言" },
];

export function getGameCategoryClass(category: GameCategoryId) {
  return `game-category-${category}`;
}

export const GAME_GAUNTLET_ID = "game-gauntlet" as const;

export const GAME_CATALOG = [
  {
    id: "mental-math",
    title: "速算挑战",
    badge: "计算",
    cardClass: "card-mental",
    url: "/pages/mental-math/index",
    category: "math",
    duration: "30 秒",
    skill: "计算速度",
    level: "轻松",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 2,
    gauntletModeWeight: 2,
  },
  {
    id: "pattern-completion",
    title: "找规律",
    badge: "逻辑",
    cardClass: "card-pattern",
    url: "/pages/pattern-completion/index",
    category: "reasoning",
    duration: "约 2 分钟",
    skill: "规律推理",
    level: "轻松",
    isHot: false,
    showInAllGames: false,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "digit-span",
    title: "顺序记忆",
    badge: "记忆",
    cardClass: "card-digit",
    url: "/pages/digit-span/index",
    category: "memory",
    duration: "1-3 分钟",
    skill: "数字与星链",
    level: "轻松",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: false,
    recommendationWeight: 2,
    gauntletModeWeight: 1,
  },
  {
    id: "twenty-four",
    title: "24 点",
    badge: "计算",
    cardClass: "card-twenty-four",
    url: "/pages/twenty-four/index",
    category: "math",
    duration: "60 秒",
    skill: "算术组合",
    level: "标准",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 2,
    gauntletModeWeight: 1,
  },
  {
    id: "rock-paper-scissors",
    title: "逆向猜拳",
    badge: "反应",
    cardClass: "card-rps",
    url: "/pages/rock-paper-scissors/index",
    category: "memory",
    duration: "1-2 分钟",
    skill: "抑制控制",
    level: "标准",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "spatial-rotation",
    title: "旋影辨形",
    badge: "空间",
    cardClass: "card-spatial-rotation",
    url: "/pages/spatial-rotation/index",
    category: "reasoning",
    duration: "约 1 分钟",
    skill: "空间推理",
    level: "标准",
    isHot: false,
    showInAllGames: false,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "hidato",
    title: "连数迷阵",
    badge: "希托达",
    cardClass: "card-hidato",
    url: "/pages/hidato/index",
    category: "reasoning",
    duration: "约 3 分钟",
    skill: "逻辑路径",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "tents-camp",
    title: "帐篷营地",
    badge: "空间",
    cardClass: "card-tents-camp",
    url: "/pages/tents-camp/index",
    category: "reasoning",
    duration: "约 2 分钟",
    skill: "约束推理",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "sumplete-grid",
    title: "删数求和",
    badge: "数理",
    cardClass: "card-sumplete-grid",
    url: "/pages/sumplete-grid/index",
    category: "math",
    duration: "约 2 分钟",
    skill: "约束推理",
    level: "进阶",
    isHot: false,
    showInAllGames: false,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "traffic-escape",
    title: "车阵突围",
    badge: "规划",
    cardClass: "card-traffic-escape",
    url: "/pages/traffic-escape/index",
    category: "reasoning",
    duration: "约 2 分钟",
    skill: "空间规划",
    level: "进阶",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 2,
    gauntletModeWeight: 1,
  },
  {
    id: "netwalk",
    title: "网络回路",
    badge: "连通",
    cardClass: "card-netwalk",
    url: "/pages/netwalk/index",
    category: "reasoning",
    duration: "约 2 分钟",
    skill: "网络规划",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "loop-line",
    title: "环线谜踪",
    badge: "回路",
    cardClass: "card-loop-line",
    url: "/pages/loop-line/index",
    category: "reasoning",
    duration: "约 3 分钟",
    skill: "约束推理",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "number-order",
    title: "星链回响",
    badge: "记忆",
    cardClass: "card-number-order",
    url: "/pages/number-order/index",
    category: "memory",
    duration: "约 2 分钟",
    skill: "路径记忆",
    level: "标准",
    isHot: false,
    showInAllGames: false,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "memory-challenge",
    title: "奇趣记忆",
    badge: "记忆",
    cardClass: "card-memory",
    url: "/pages/memory-challenge/index",
    category: "memory",
    duration: "失误即止",
    skill: "N-back",
    level: "进阶",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 2,
    gauntletModeWeight: 3,
  },
  {
    id: "multiple-object-tracking",
    title: "追踪任务",
    badge: "专注",
    cardClass: "card-mot",
    url: "/pages/multiple-object-tracking/index",
    category: "memory",
    duration: "每轮 6 秒",
    skill: "视觉追踪",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "word-scramble",
    title: "词语拼盘",
    badge: "语言",
    cardClass: "card-word-scramble",
    url: "/pages/word-scramble/index",
    category: "language",
    duration: "约 2 分钟",
    skill: "语言重组",
    level: "标准",
    isHot: false,
    showInAllGames: false,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
  {
    id: "bird-count",
    title: "农场清点",
    badge: "观察",
    cardClass: "card-bird-count",
    url: "/pages/bird-count/index",
    category: "memory",
    duration: "约 2 分钟",
    skill: "动态计数",
    level: "标准",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: true,
    showBestScore: true,
    recommendationWeight: 1,
    gauntletModeWeight: 2,
  },
  {
    id: "flip-lights",
    title: "翻灯电台",
    badge: "推理",
    cardClass: "card-flip-lights",
    url: "/pages/flip-lights/index",
    category: "reasoning",
    duration: "约 2 分钟",
    skill: "步骤规划",
    level: "进阶",
    isHot: true,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: true,
    recommendationWeight: 2,
    gauntletModeWeight: 1,
  },

  {
    id: GAME_GAUNTLET_ID,
    title: "游戏大闯关",
    badge: "闯关",
    cardClass: "card-game-gauntlet",
    url: "/pages/game-gauntlet/index",
    category: "challenge",
    duration: "3 局连续",
    skill: "综合训练",
    level: "进阶",
    isHot: false,
    showInAllGames: true,
    canAppearInGauntlet: false,
    showBestScore: false,
    recommendationWeight: 1,
    gauntletModeWeight: 1,
  },
] satisfies GameCatalogItem[];

export const HOT_GAME_IDS = GAME_CATALOG
  .filter((game) => game.isHot)
  .map((game) => game.id);

const GAME_LIST_PRIORITIES: Partial<Record<TrainingGameId, number>> = {
  "digit-span": 0,
  "memory-challenge": 1,
  "bird-count": 2,
  "multiple-object-tracking": 3,
  "traffic-escape": 0,
  "flip-lights": 1,
  hidato: 2,
};

export const ALL_GAME_ITEMS = GAME_CATALOG
  .filter((game) => game.showInAllGames)
  .sort((left, right) => (
    (GAME_LIST_PRIORITIES[left.id] ?? 100) - (GAME_LIST_PRIORITIES[right.id] ?? 100)
  ));

export const GAME_CATEGORIES = CATEGORIES.filter((category) =>
  ALL_GAME_ITEMS.some((game) => game.category === category.id),
);

export interface HomeGameGroup {
  id: GameCategoryId;
  gameIds: TrainingGameId[];
}

export const HOME_GAME_GROUPS: HomeGameGroup[] = [
  { id: "reasoning", gameIds: ["traffic-escape", "flip-lights", "netwalk"] },
  { id: "memory", gameIds: ["memory-challenge", "bird-count", "digit-span"] },
  { id: "math", gameIds: ["mental-math", "twenty-four"] },
];
export const HOME_GAME_ITEMS = HOME_GAME_GROUPS.flatMap((group) =>
  group.gameIds.map((id) => ALL_GAME_ITEMS.find((game) => game.id === id)!),
);

export const HOT_GAME_ITEMS = GAME_CATALOG.filter((game) => game.isHot);
export const GAUNTLET_CANDIDATE_GAMES = GAME_CATALOG.filter((game) => game.canAppearInGauntlet);

export const GAME_TITLE_MAP: Record<TrainingGameId, string> = {
  memory: "奇趣记忆",
  "memory-challenge": "奇趣记忆",
  rps: "逆向猜拳",
  "rock-paper-scissors": "逆向猜拳",
  "mental-math": "速算挑战",
  "twenty-four": "24 点",
  "digit-span": "数字广度记忆",
  mot: "追踪任务",
  "multiple-object-tracking": "追踪任务",
  pattern: "找规律",
  "pattern-completion": "找规律",
  "number-order": "星链回响",
  "head-count": "农场清点",
  "word-scramble": "词语拼盘",
  "bird-count": "农场清点",
  "color-trap": "颜色陷阱", // 仅用于历史训练记录
  "spatial-rotation": "旋影辨形",
  hidato: "连数迷阵",
  "tents-camp": "帐篷营地",
  "flip-lights": "翻灯电台",
  "sumplete-grid": "删数求和",
  "traffic-escape": "车阵突围",
  "music-theory": "音符小探险", // 仅用于历史训练记录
  netwalk: "网络回路",
  "loop-line": "环线谜踪",
  "game-gauntlet": "游戏大闯关",
};

export function getTrainingEntryId(id: TrainingGameId) {
  return id === "number-order" ? "digit-span" : id;
}

export function getGameById(gameId: TrainingGameId) {
  const game = ALL_GAME_ITEMS.find((item) => item.id === getTrainingEntryId(gameId));
  if (game && gameId === "number-order") return { ...game, url: game.url + "?mode=stars" };
  return game ?? null;
}

function normalizeSearch(value: string) {
  return value.toLowerCase().replace(/[\s-]+/g, "");
}

export function groupGames(items: GameCatalogItem[], query: string, level?: GameLevel) {
  const terms = query.trim().split(/\s+/).map(normalizeSearch);
  const categories = items === HOME_GAME_ITEMS
    ? HOME_GAME_GROUPS.map(({ id }) => ({
        id,
        title: id === "reasoning" ? "趣味推理" : id === "memory" ? "记忆与专注" : "计算与数理",
      }))
    : GAME_CATEGORIES;
  return categories.map((category) => ({
    ...category,
    games: items.filter((game) => {
      if (game.category !== category.id || (level && game.level !== level)) return false;
      const aliases = game.id === "digit-span" ? ["数字广度记忆", "星链回响", "路径记忆", "短时记忆"] : [];
      const fields = [game.title, game.badge, game.skill, game.duration, game.level, category.title, ...aliases]
        .map(normalizeSearch);
      return terms.every((term) => fields.some((field) => field.includes(term)));
    }),
  })).filter((category) => category.games.length > 0);
}
