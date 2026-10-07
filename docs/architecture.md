# Repository architecture

> 目录约定：小程序工程位于 `miniprogram/`；本文的 `src/`、`tests/`、`config/`、`package.json` 和题库生成脚本路径以该目录为基准，所有 npm 命令先在仓库根目录执行 `cd miniprogram`。`docs/`、`asset-backups/`、`cloudfunctions/` 及共享 `scripts/` 位于仓库根目录；历史记录中的路径按记录时的布局理解。

This is the durable architecture entry point for a new GPT session working on
`brain-games`. It describes the boundaries that exist today and the direction
for incremental cleanup. It does not replace the game-specific README files,
the [points economy](points-economy.md), or the
[repository cleanup checklist](repository-cleanup.md).

## Directory responsibilities

The current route implementation remains under `src/pages/`. The target tree
below is a navigation map for new work; it is intentionally incremental rather
than a requirement to move every existing file in one change.

The target boundaries are `src/pages/`, `src/domain/`,
`src/infrastructure/` and `src/shared/`; their responsibilities are shown in
the tree and dependency rule below.

```text
src/
  pages/                       Taro route entry modules and current game flows
  features/
    games/<game-id>/           game controller, views, components, pure rules
    pet/                       pet UI and custom-pet flows
    training-records/          training history UI
  domain/
    training/                  game ids, records, scoring and settlement contracts
    pet/                       pet entities, storage shapes and asset references
  infrastructure/
    cloudbase/                 CloudBase clients and repositories
    storage/                   Taro storage adapters
    audio/                     audio runtime services
  shared/
    components/                reusable presentation components
    hooks/                     reusable lifecycle hooks
    navigation/                typed routes and share metadata
  config/                      build/runtime manifests without UI dependencies
```

Routes are registered in `src/app.config.ts`. Game cards, categories, weights,
URLs and gauntlet eligibility are registered in
`src/config/gameCatalog.ts`. Share payloads are registered in
`src/utils/share.ts`. Current storage, scoring, pet and gauntlet helpers live
under `src/utils/`; do not invent a second storage key or reward path while
the incremental migration is in progress.

## Dependency direction

The allowed direction is:

```text
pages/features -> domain/shared -> infrastructure adapters
config         -> domain types
infrastructure -> domain types
domain         -> no page or component modules
```

Pages and feature controllers may compose domain rules, shared UI and
infrastructure adapters. Pure domain code must not import a Taro page, React
component or route module. `config` owns manifests and stable domain-facing
types, while CloudBase, storage and audio implementations stay behind
infrastructure boundaries. When a legacy module violates this direction, add
a characterization test and migrate its type/adapter in a small follow-up;
Task 11 documents the boundary and does not perform the broad migration.

## Game lifecycle: Traffic Escape reference

Traffic Escape is the reference for the lightweight three-surface flow named
`index/play/result`:

```text
index (start/catalog) -> play (active run) -> result (sealed result)
```

`src/pages/traffic-escape/run.ts` owns the game-specific serializable payload
and result type. `src/utils/gameFlowSession.ts` owns the generic local run
lifecycle. A run is stored under a key scoped by `gameId + runId`, and its
status is guarded as a sequential local state transition from `active` to
`settled` or `abandoned`.

- `index.tsx` selects the difficulty, reads the gauntlet preset when present,
  creates the run, and navigates to `play`.
- `play.tsx` reads and updates only an active run. On a solved puzzle it first
  calls `settleTrafficEscapeRun()`; only a non-null return may continue to
  reward, record, or navigate. This is the exactly-once settlement guard.
- `result.tsx` reads a settled run and renders the sealed result. It redirects
  invalid or active runs back to the start surface. Its home actions use
  replacement navigation, so a completed puzzle is not restored by Back.

The run payload is JSON-serializable local state, not a full puzzle encoded in
the URL and not transient React memory. Keep `runId` in the query only as the
lookup handle. `abandonGameRun()` is used for an interrupted active run.

The product terminology may call this an **exactly-once settlement** flow, but
the implementation provides a **single-client best-effort repeated-call
guard**, not a distributed atomic guarantee. `gameFlowSession.ts` performs a
synchronous local read, status check and write. In the same JavaScript client,
duplicate taps or a remounted callback see the non-active status and return
`null`; there is no compare-and-swap, cross-process lock, server idempotency
token or transaction. Do not describe this local guard as atomic or as proof
against concurrent clients.

## Settlement and gauntlet sequence

For an ordinary completed game, the canonical order is:

1. Compute the game score and call `getAwardedPoints()` from
   `src/utils/trainingStorage.ts`.
2. Mark the run settled (Traffic Escape uses
   `settleTrafficEscapeRun()`); stop if the result is null because another
   callback already settled it.
3. Call `addPointsToPet()` with the same game id, score, difficulty and reward
   policy.
4. Call `recordTrainingSession()` once with the raw score, awarded points,
   duration, mode/difficulty and outcome.

Pet points must remain on the shared `getAwardedPoints()` and
`addPointsToPet()` pipeline. Pages must not hand-roll difficulty multipliers,
caps or direct balance writes. The canonical rules and game-specific rates
are in [docs/points-economy.md](points-economy.md).

When a route is a game-gauntlet leg, call
`completeGauntletLegIfNeeded()` after the run is sealed and return immediately
when it handles the leg. A leg does not write an ordinary training record or
grant points independently. The gauntlet later sums its three leg awards,
uses an explicit reward policy with `maxPoints` equal to that sum, grants once,
and writes only the `game-gauntlet` record. This prevents double settlement.

Interrupted ordinary runs may record an `interrupted` session with zero score
and zero awarded points. Interrupted gauntlet legs report through the gauntlet
callback and do not create an ordinary record.

## Backend API and remote assets

The user-data services retain some historical `cloud/` names, but their
runtime boundary is the configured FastAPI HTTP service. The client obtains a
WeChat login code through Taro, sends it to the backend, and uses the returned
short-lived bearer token for snapshot and pet requests. The backend exchanges
the code for the same AppID's OpenID; client-supplied OpenIDs do not authorize
requests. `WECHAT_APP_SECRET` and the JWT signing key stay on the server.
`TARO_DEV_IDENTITY` is only for local H5 development, and production builds
ignore it.

The backend stores original CloudBase documents as JSONB in PostgreSQL and
decodes supported Extended JSON wrappers only for business reads. Public,
versioned images, audio and vehicle atlases are served from `/assets/`; source
uploads under `users/` stay private and are read through owner-authorized,
short-lived URLs. The API and its durable worker use one persistent `DATA_DIR`
volume, while PostgreSQL uses a separate persistent volume. Do not expose the
whole storage directory from a reverse proxy.

Reusable or package-heavy images and audio retain Git source backups under
`asset-backups/cloudbase-images/` and `asset-backups/cloudbase-audio/`.
`config/remote-assets.json` is the manifest for `petAssetVersion`,
`audioAssetVersion` and `trafficVehicleAssetVersion`; runtime paths in
`src/config/remoteAssets.ts` include those versioned values. The client appends
these paths to `TARO_ASSET_BASE_URL`. Remote asset replacement means a new
versioned path, a client manifest/reference update and `npm run assets:check`.
That check validates repository copies; it does not upload or publish the
backend assets. The old CloudBase functions and their deployment scripts remain
as migration rollback history. The mini program's current API and asset
runtime does not require `wx.cloud`.

Local backend setup, Compose deployment, persistent-volume operations and the
safe cutover sequence are documented in
[`docs/backend-migration.md`](backend-migration.md) and
[`backend/README.md`](../backend/README.md).

## Generated and historical files

Generated source is an output of an explicit generator, not a hand-edited
source of truth. For example,
`src/pages/traffic-escape/hardPuzzles.generated.ts` is generated by
`npm run traffic-escape:puzzles` from
`scripts/generate-traffic-escape-hard-puzzles.ts`; edit the generator and rerun
it when the certified bank changes. Generated files must retain their header
and should be reviewed as a complete output diff.

Historical plans/specs/reviews can explain decisions but are not runtime
contracts. Use current source, focused tests, this guide,
`docs/game-module-contract.md`, and `docs/points-economy.md` as the working
authority. The [cleanup checklist](repository-cleanup.md) records retained
external entries and completed cleanup evidence; do not turn it into a license
to delete user-owned output or active runtime assets.

## Durable decision authority

The following map is the extracted authority for decisions that used to be
spread across historical plans and specs. When a historical document disagrees
with one of these entries, the current source and its focused tests win.

| Decision | Current authority | Focused evidence |
| --- | --- | --- |
| Traffic Escape start/play/result flow, serialized run payload and the local repeated-call settlement guard | `src/pages/traffic-escape/{index,play,result}.tsx`, `src/pages/traffic-escape/run.ts`, `src/utils/gameFlowSession.ts` | `tests/unit/gameFlowSession.test.ts`, `tests/unit/trafficEscapeRun.test.ts`, `tests/unit/trafficEscapeGameLogic.test.ts` |
| Shared points conversion, ordinary settlement order and gauntlet exception | `src/utils/trainingStorage.ts`, `src/utils/gameGauntlet.ts`, `docs/points-economy.md` | `tests/unit/trainingStorage.test.ts`, `tests/unit/gameGauntlet.test.ts`, `tests/unit/stickerRewards.test.ts` |
| Route/catalog/share registration and compatibility IDs/storage | `src/app.config.ts`, `src/config/gameCatalog.ts`, `src/utils/share.ts`, `src/utils/trainingStorage.ts` | `tests/unit/gameCatalog.test.ts`, `tests/unit/readmeGameCatalog.test.ts`, `tests/unit/trainingStorage.test.ts` |
| Versioned CloudBase-backed image/audio paths and source backups | `config/remote-assets.json`, `src/config/remoteAssets.ts`, `asset-backups/cloudbase-*`, `scripts/sync-cloudbase-images.sh`, `scripts/sync-cloudbase-audio.sh` | `tests/unit/remoteAssets.test.ts`, `npm run assets:check`, `npm run audio:check` |
| Certified hard-puzzle source of truth and deterministic offline generation | `scripts/generate-traffic-escape-hard-puzzles.ts`, `src/pages/traffic-escape/hardPuzzles.generated.ts`, `package.json` (`traffic-escape:puzzles`) | `tests/unit/trafficEscapePuzzleGenerator.test.ts`, `tests/unit/trafficEscapePuzzleQuality.test.ts`, `tests/certification/trafficEscapePuzzleCertification.test.ts` |
| Local/static verification versus live WeChat, device, CloudBase and CDN evidence | `package.json` scripts, `docs/verification.md`, this guide | `tests/unit/architectureDocs.test.ts`; commands below prove only their stated local/static boundary |

## Verification commands and evidence boundaries

Use the smallest relevant command during development, then the phase gate:

```bash
npm test                              # fast/default Jest suite
npm run test:puzzle-certification    # explicit 36-puzzle curated-candidate certification
npm run typecheck                    # TypeScript compilation without emit
npm run lint                         # ESLint plus repository rule validator
npm run assets:check                 # CloudBase asset backup/manifest check
npm run audio:check                  # CloudBase audio backup check
npm run secrets:check                # secret pattern scan
npm run build:weapp                  # package build only
npm run verify                       # fast suite + typecheck + lint + checks
git diff --check                     # whitespace/error marker check
```

`npm test` intentionally excludes the expensive certification suite. Run
`npm run test:puzzle-certification` when changing the Traffic Escape generator,
puzzle quality rules, or `hardPuzzles.generated.ts`; a release review should
include both suites. The certification command filters the finite
`CURATED_HARD_CANDIDATE_SEEDS` list by its approved seed range and selects 36
structurally diverse entries. It is a curated candidate scan, not an
exhaustive scan of every integer seed in that range. `npm run verify` is a
local/static gate and does not upload assets or deploy functions.

Build output proves that Taro produced a package. It is not live WeChat
Developer Tools evidence, a physical-device interaction check, a CloudBase
deployment proof, or a production CDN/cache proof. Report those live/device
checks separately and only when actually performed.

## Repository architecture cleanup closeout

The repository architecture cleanup reached its final local/static gate on
2026-09-10. The verification baseline was the clean implementation tree at
`a3fdba8` (`test: follow extracted result share views`), with the final
documentation and closeout commits intentionally following this verification.

The completed deletion inventory is:

- 5 unreferenced source/fixture/asset candidates from the Task 7 audit,
  including the obsolete audio hook, custom-pet fixture, food asset and two
  pose-reference assets;
- 7 obsolete app-icon variants, while the two manifest-selected icons remain;
- 23 broken `.claude/skills/` symlinks;
- 2 stale repository metadata files (`.trae/documents/plan_20260212_094742.md`
  and the completed Traffic Escape task report); and
- 12 historical plan/spec documents whose implementation authority and
  rationale were already extracted into current source/tests and durable docs.

The retained inventory is deliberate: `CLAUDE.MD`, `.claude/settings.json`,
and `skills-lock.json` remain possible external tool entry points; the cleanup
design spec remains the approved rationale; runtime asset backups and the
certified generated puzzle source remain active authorities; and the two
user-owned `output/official-account/hidato/` and
`output/official-account/memory-challenge/` directories remain untouched and
untracked. Historical documents that still carry unfinished device,
CloudBase, upload, or product rationale also remain listed in the cleanup
checklist.

Formatting is an incremental gate, not a claim of zero repository debt. The
Task 19 full-glob baseline measured 157 files with existing formatting debt.
The current `format`/`format:check` scripts use an explicit allowlist covering
the durable docs/config and every route/panel touched through Task 21; future
formatting work can extend that allowlist in scoped batches.

The final verification command was:

```bash
npm test && npm run test:puzzle-certification && npm run typecheck && npm run lint && npm run format:check && npm run assets:check && npm run audio:check && npm run secrets:check && npm run build:weapp && git diff --check
```

It passed on 2026-09-10: the fast suite reported 56 suites and 427 tests,
Traffic Escape certification reported 1 suite and 6 tests in 673.535 seconds,
and typecheck, lint, format, asset/audio/secrets checks, build and diff check
all exited successfully. The architecture scan found no forbidden inward
imports from `src/config`, `src/services`, `src/utils` or `src/domain` into
`src/pages`; settlement ownership remains in the shared service/gauntlet
pipeline. These are repository/build/mocked local results only, not live
WeChat Developer Tools, device, CloudBase deployment, upload or publication
evidence.
