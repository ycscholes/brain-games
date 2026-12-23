# Agent Instructions

<!-- context7 -->
Use Context7 MCP to fetch current documentation whenever the user asks about a library, framework, SDK, API, CLI tool, or cloud service -- even well-known ones like React, Next.js, Prisma, Express, Tailwind, Django, or Spring Boot. This includes API syntax, configuration, version migration, library-specific debugging, setup instructions, and CLI tool usage. Use even when you think you know the answer -- your training data may not reflect recent changes. Prefer this over web search for library docs.

Do not use for: refactoring, writing scripts from scratch, debugging business logic, code review, or general programming concepts.

## Steps

1. Always start with `resolve-library-id` using the library name and the user's question, unless the user provides an exact library ID in `/org/project` format.
2. Pick the best match (ID format: `/org/project`) by: exact name match, description relevance, code snippet count, source reputation (High/Medium preferred), and benchmark score (higher is better). If results don't look right, try alternate names or queries.
3. `query-docs` with the selected library ID and the user's full question, not single words.
4. If you weren't satisfied with the answer, call `query-docs` again for the same library with `researchMode: true`.
5. Answer using the fetched docs.
<!-- context7 -->

## Git Workflow

- After making any code change, run the relevant verification commands, stage only the files related to that task, and create an automatic `git commit`.
- Do not include unrelated existing worktree changes in the commit.
- If verification or commit cannot be completed, report the exact command, failure reason, and affected files.

## Gameplay and Points Economy

- Any new game, game rewrite, scoring change, difficulty change, training record change, or pet reward change must stay aligned with `docs/points-economy.md`.
- Award pet points only through the shared points pipeline (`getAwardedPoints()` and `addPointsToPet()`); do not hand-roll game-specific multipliers or caps in page components.
- When changing a game's score range, difficulty mapping, `gameId`, mode format, or reward behavior, update `docs/points-economy.md` and the relevant unit tests in the same task.
- For lightweight mini-game screening, prefer compact mechanics with multi-step reasoning, memory transformation, planning, adaptive difficulty, or meaningful mode variation. Filter out shallow one-step visual matching and Flanker/arrow-interference/center-target judgment concepts even when they are cheap to build.

## Image Generation Workflow

- For all generated project images, use the built-in Codex `image_gen` tool.
- Do not generate project image assets with Pillow-only drawing scripts, SVG placeholders, Midjourney, Stable Diffusion, DALL-E web prompts, or other external generators unless the user explicitly overrides this.
- For transparent PNG assets, generate with `image_gen` on a flat chroma-key background, remove the key locally, validate alpha/edges/bounds, and save the final asset into the repository.
- Follow `docs/superpowers/generation/image-gen-asset-workflow.md` for pet sprites and other generated bitmap assets.

## Alibaba Cloud deployment and public assets

- Production runs on Alibaba Cloud ECS with FastAPI, a worker, PostgreSQL and Nginx. Use the existing HTTP API and versioned HTTPS paths under `/assets/`. Never use legacy deployment instructions or restore old cloud function settings.
- Store public image and audio sources in `asset-backups/aliyun-images/` and `asset-backups/aliyun-audio/`. Keep private user files out of public storage. Do not bundle new reusable asset packs under `src/assets/` without an explicit request.
- Update `miniprogram/config/remote-assets.json` before changing published content. Run `npm run assets:check` or `npm run audio:check` from `miniprogram/`. Preview with `npm run assets:upload -- --dry-run` or the audio equivalent.
- For an authorized release, follow `asset-backups/aliyun-images/README.md`. Use Workbench with the intended ECS region and instance. Verify with `npm run assets:verify` or `npm run audio:verify`, then check HTTPS and the client. If access fails, report the blocker and keep the same provider.
- `legacy/` and dated plans are migration evidence only. They do not define current deployment workflows.

## Repository Layout

- `backend/` and `miniprogram/` are sibling projects in this repository.
- Run all small-program npm commands from `miniprogram/`; its source, tests, config, environment files and WeChat project config live there.
- Shared docs, asset backups, legacy migration archives and repository scripts remain at the repository root. Traffic Escape generator scripts live in `miniprogram/scripts/`.
- Import `miniprogram/` in WeChat Developer Tools; build output is `miniprogram/dist/`.
- Use ordinary branches in this checkout, not Git worktrees.
