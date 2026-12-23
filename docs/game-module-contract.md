# Game module contract

> 目录约定：小程序工程位于 `miniprogram/`；本文的 `src/`、`tests/`、`config/`、`package.json` 和题库生成脚本路径以该目录为基准，所有 npm 命令先在仓库根目录执行 `cd miniprogram`。`docs/`、`asset-backups/`、`legacy/` 及共享 `scripts/` 位于仓库根目录；历史记录中的路径按记录时的布局理解。

This contract is the checklist for adding or changing a game without creating
a second route, reward or storage convention. It complements the repository
[architecture guide](architecture.md), the [points economy](points-economy.md)
and the [cleanup checklist](repository-cleanup.md).

## Required surfaces

Every public game module must have an auditable implementation for each item
below. Existing games may colocate these responsibilities in `src/pages/<id>/`
until an incremental extraction is approved, but a new change must preserve
the same boundaries.

| Surface | Authority and contract |
| --- | --- |
| route registration | Add the Taro route in `src/app.config.ts`; route names use the canonical page path and remain compatible with existing links. |
| catalog registration | Add the canonical item to `src/config/gameCatalog.ts`, including `id`, title, URL, category, duration, level, visibility, score display, recommendation weight and gauntlet eligibility. |
| share metadata | Add the page path and user-facing titles to `src/utils/share.ts`; use `usePageShare()` in the route that owns the share surface. |
| pure logic | Keep deterministic rules, generation, validation and scoring in `gameLogic.ts` or an equivalent domain file; keep them independent of Taro UI and storage where practical. |
| tests | Add focused Jest tests for generation, scoring, state transitions, boundaries and compatibility behavior; run the focused test before the broad suite. |
| points economy | Follow `docs/points-economy.md`; compute rewards with `getAwardedPoints()` and add them with `addPointsToPet()`, never with page-local multipliers or direct balance writes. |
| gauntlet | Register only if the game can accept the gauntlet preset and return its raw score, difficulty, mode and awarded points through `completeGauntletLegIfNeeded()`. A leg must not grant or record ordinary rewards. |
| result surface | Ordinary games own one clear result surface (or an explicitly documented inline result); score sharing and result-only actions belong there, not on the start/catalog screen. |

## Shared training UI and review

Use `TrainingStart` and `TrainingResult` from `src/components/TrainingSurface.tsx`
for the start and result layouts. Keep game-specific controls in the start
content and put play-only styles on the play route. Keep the raw score and
awarded points separate. Pass the sealed totals through to the result page.

For games with discrete mistakes, use the optional local run field
`review` and `addMistake` from `src/domain/training/review.ts` to retain
the latest 20 entries. A game that ends on the first mistake can derive
the entry from its final state. Capture the displayed question and answers
before advancing or shuffling. Pass entries to `TrainingResult` via
`mistakes`. Missing entries in legacy runs must be safe. Keep the answers
out of synced records and share cards. For open-ended puzzles display
meaningful statistics such as moves, time or hints.

## Lifecycle and settlement ownership

For a multi-surface game, use `index` for start/catalog, `play` for active
interaction and `result` for a sealed result. Store a JSON-serializable run
payload behind a local `runId` when navigation or reload must survive page
recreation. Exactly one module owns settlement: it computes the score, calls
the shared points conversion, then performs ordinary reward/record work only
when the active run's local transition succeeds. The product terminology may
call this an **exactly-once settlement** flow, but it is a **single-client
best-effort repeated-call guard**, not a distributed atomic guarantee: the
current helper does a synchronous local read/status check/write without
compare-and-swap, cross-process locking, a server idempotency token or a
transaction.

Traffic Escape is the reference implementation:

- `src/pages/traffic-escape/run.ts` defines the payload/result boundary;
- `src/utils/gameFlowSession.ts` scopes storage by `gameId + runId` and allows
  `active -> settled|abandoned` only once;
- `index.tsx`, `play.tsx` and `result.tsx` own start, active play and sealed
  rendering respectively;
- `play.tsx` calls `settleTrafficEscapeRun()` before
  `addPointsToPet()`/`recordTrainingSession()` and redirects to result with
  replacement navigation;
- a gauntlet route calls `completeGauntletLegIfNeeded()` and returns when it
  handles the leg, leaving final aggregate settlement to the gauntlet.

Do not settle from both a page effect and a button callback. Do not award based
on a result-page mount. If a run is already settled/abandoned, a sequential
second attempt in the same client is a no-op. Back, duplicate taps and route
remounts should not restore an active completed puzzle or grant again; this is
not proof against concurrent clients or a process crash between local writes.

## IDs, modes, storage and compatibility

Use the long canonical `gameId` values in `src/utils/trainingStorage.ts` and
`src/config/gameCatalog.ts`. Existing aliases such as `memory`, `rps`, `mot`
and `pattern` are compatibility data; do not remove or rename them while
migrating. Preserve existing storage keys, serialized fields, route query
parameters and historical records unless a migration with tests is explicitly
approved.

For games with modes, define the mode format in the game module and record it
consistently in the training record. A gauntlet preset supplies mode/difficulty
from its session; the child route must not reopen an independent selection UI.
Keep game score semantics separate from pet awarded points: caps and
conversion rates must not change the displayed/raw game score.

## Assets and generated outputs

Use versioned remote paths from `config/remote-assets.json` for package-heavy
Alibaba Cloud ECS assets and keep source backups in `asset-backups/aliyun-*`. A
replacement requires a new version, client reference update, `npm run
assets:check`, and an explicit upload only when the task asks for refreshing
the remote copy. Same-path overwrite is not a cache-safe release process.

Generated files can be committed runtime inputs, but they are not edited by
hand. Update their generator script, run the named generation command, inspect
the full diff, and run the generator's focused tests. In particular,
`hardPuzzles.generated.ts` is produced by
`npm run traffic-escape:puzzles`; full certification is separate from the fast
suite. The generator filters the finite `CURATED_HARD_CANDIDATE_SEEDS` list by
an approved range and selects structurally diverse entries. It is not an
exhaustive scan of every integer seed in that range.

## Current authority map

These source and test locations are the durable evidence behind the contract;
historical implementation plans are not a second contract.

| Contract decision | Current source | Focused tests |
| --- | --- | --- |
| Route, catalog and share registration | `src/app.config.ts`, `src/config/gameCatalog.ts`, `src/utils/share.ts` | `tests/unit/gameCatalog.test.ts`, `tests/unit/readmeGameCatalog.test.ts` |
| Pure rules, score boundaries and state transitions | each game's `gameLogic.ts` (or equivalent domain file) | `tests/unit/*GameLogic.test.ts`, including `trafficEscapeGameLogic.test.ts` and `trafficEscapeRun.test.ts` |
| Shared points pipeline and gauntlet short-circuit | `src/utils/trainingStorage.ts`, `src/utils/gameGauntlet.ts` | `tests/unit/trainingStorage.test.ts`, `tests/unit/gameGauntlet.test.ts` |
| Ordinary result-only sticker action and reward safety | `src/components/stickers/StickerShareButton.tsx`, `src/utils/stickerPublishing.ts`, `src/utils/stickerRewards.ts` | `tests/unit/stickerPublishing.test.ts`, `tests/unit/stickerRewards.test.ts` |
| Compatibility aliases and storage shape | `src/utils/trainingStorage.ts`, each route's existing storage constants | `tests/unit/trainingStorage.test.ts` and the affected game's focused suite |
| Generated runtime inputs | generator named by the generated-file header and `package.json` script | generator/quality unit tests plus the explicit certification suite |

## Validation checklist

Before committing a game change, run the focused logic/route tests and the
relevant checks. At minimum, use:

```bash
npx jest tests/unit/<game-or-contract>.test.ts --runInBand
npm run typecheck
npm run lint
npm test
```

When puzzle generation or quality changes, also run:

```bash
npm run test:puzzle-certification
```

The aggregate `npm run verify` command is the fast static gate and includes
asset/audio/secrets checks plus `git diff --check`. `npm run build:weapp`
validates package generation only. Neither build nor Jest is live evidence of
WeChat Developer Tools, a physical device, Alibaba Cloud ECS production state, remote
CDN freshness or a published release; record those as separate evidence only
after performing them.

## 新游戏 UI 标准

以「帐篷营地」和「删数求和」的训练流程为参照。每个游戏可以用棋盘、图形和一种强调色表达主题；目录、页面信息顺序和主操作沿用项目惯例。

| 界面 | 实现约定 | 验收方法 |
| --- | --- | --- |
| 入口卡片 | 在 gameCatalog 配置名称、类别、难度、时长、训练能力和成绩展示。沿用全部游戏页的 game-card 和 game-meta 结构、分类标签与最高分格式。专属 cardClass 只补充主题背景或图案。 | 与相邻同类游戏并排检查边距、标题及标签层级；完成一局后再看最高分。 |
| 游戏开始 | 顶部居中排列标识、名称和一句玩法目标。规则卡交代操作、影响范围和完成条件；有模式或关卡时显示当前选择及进度。主按钮明确写出开始或继续。 | 首次进入能判断第一步该做什么；小屏可滚动到底，底部按钮不会遮住选项。 |
| 游戏过程 | 顶部状态卡展示本局关卡、目标和当前成绩或步数；中部面板留给主要操作。颜色之外再用形状、文字或符号区分关键状态。重试等次要操作与棋盘分区。 | 进入后能辨认当前目标；连续操作后状态卡和棋盘同步更新，边缘格可点击。 |
| 游戏结果 | 结果卡突出原始成绩，分项展示实际表现及宠物积分。关卡制游戏提供下一关，最后一关明确显示全部完成并允许重玩。 | 通关后检查原始分、奖励和下一步入口；重新查看成绩不会重复结算。 |

实现时优先复用项目已有样式与控件。验收时在微信开发者工具从真实入口走完开始、操作、通关及再玩流程；构建与逻辑测试另行记录。
