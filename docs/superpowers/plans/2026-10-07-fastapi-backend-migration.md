> 历史记录。本文的环境、发布命令和云端路径已过期。当前操作以[阿里云 ECS 发布说明](../../../asset-backups/aliyun-images/README.md)为准。

# FastAPI 后端迁移实施计划

> **For agentic workers:** 使用 superpowers:subagent-driven-development，编码模型固定 GPT-6-Luna xhigh；当前模型完成各阶段审核与最终验收。用户已确认设计和环境，不再重复申请普通操作许可。

**Goal:** 真实备份微信云开发数据与资源，迁移为本地可运行且支持独立服务器部署的 FastAPI 后端。

**Architecture:** FastAPI、PostgreSQL、持久化公共静态资源及私有源图目录；前端改用 HTTP API，保留现有快照和宠物业务契约。生产微信登录使用同一 AppID 保持 OPENID，开发身份必须显式启用。

**Tech Stack:** Python/FastAPI/PostgreSQL，现有 Taro/TypeScript 前端，CloudBase CLI 只读导出，Docker Compose 部署。

## 执行约束

- 工作目录使用项目主检出目录；普通分支 codex/fastapi-backend-migration，禁止 worktree。
- 不碰已有未跟踪 app icon 和 output/official-account 两个目录。
- 编码、脚本和测试由指定 Luna 模型编写；当前模型只写计划、审核、执行验证和备份命令。
- 原环境 <legacy-env-id> 只读，禁止部署、删除或清空。
- 原始用户数据与备份必须 Git 忽略，不能输出完整文档或凭据到聊天。
- 先写覆盖真实失败风险的测试，验证失败，再实现；每阶段验证通过后按文件清单提交。
- 当前模型验收而非重复委派审核，遵循用户模型分工。

## Task 1：完整只读导出工具与真实备份

Files: legacy/export-cloudbase.mjs、legacy/verify-cloudbase-backup.mjs、.gitignore、tests/unit/cloudbaseBackup.test.js、docs/backend-migration.md。

- [x] 测试分页、多集合、资源路径安全、失败不报成功、哈希校验和重复导出。
- [x] 使用已安装 tcb 的 --help 和 SDK/CLI 实现枚举所有集合，逐页读取全部文档并比较前后数量；保留 _id 和 OPENID。
- [x] 枚举所有对象并下载，保留版本路径；不只下载代码引用的四个集合与静态图片。备份函数代码、可读取索引/规则/触发器配置。
- [x] 导出目录用 tmp/cloudbase-export/<timestamp>，保存 manifest、sha256、错误与计数报告；备份权限收紧。
- [x] 执行真实导出并 verify；报告文档数、对象数/字节数、可获取配置和缺失项。
- [x] npm test -- --runTestsByPath tests/unit/cloudbaseBackup.test.js；npm run secrets:check；git diff --check；提交任务文件。

## Task 2：FastAPI 基础、身份、快照和导入恢复

Files: backend/app/{main,settings,auth,db,snapshots}.py、backend/requirements*.txt、backend/tests/、backend/scripts/、backend/.env.example。

- [x] 测试认证、到期 token、两用户隔离、生产拒绝开发身份、正常与明确清除同步、误清空拒绝、预留余额和自定义宠物保留。
- [x] PostgreSQL 保留原始集合文档 JSON，快照业务同步使用事务；客户端传入 OPENID 无授权效力。
- [x] 微信 jscode2session 登录，服务端保存凭据、签发有效期 token；提供仅显式开启的本地登录。
- [x] 导入工具 verify/dry-run，默认非空目标拒绝覆盖，恢复所有集合和资源映射并校验计数/hash。
- [x] 隔离本地 PostgreSQL 数据库，Python venv 安装依赖；pytest，真实 uvicorn 启动与 HTTP 登录/同步/重启读取测试。
- [x] secrets:check、diff check 和限定文件提交。

## Task 3：文件、旧宠物与可配置 AI worker

Files: backend/app/{files,custom_pets,worker,ai_provider}.py、backend/tests/test_{files,custom_pets,worker}.py。

- [x] 根据 cloudfunctions/shared/customPetDomain.js 及 customPetApi/index.js 移植八个 action 契约、300 积分预留、权益限制和状态迁移。
- [x] 原生成宠物支持状态、资源 URL、领养、取消、删除；四动作资源旧 fileID 可解析到迁移文件。
- [x] 上传校验文件实际格式、4MB、拥有者和安全路径；私有源图不在公共挂载目录，资源读取使用授权或有期限签名。
- [x] AI 未配置时在 createUploadIntent/submit/reroll 明确不可用且不扣积分；可配置外部提供方返回真实四动作结果，不能伪造生成。
- [x] worker 任务持久化、重启恢复、幂等、防并发重复消费、失败退款和可取消；恢复导入任务不能自动扣费或触发收费外部请求。
- [x] pytest 对真实业务/权限/事务行为覆盖；限定文件提交。

## Task 4：前端全面切换 HTTP

Files: src/config/{backend,remoteAssets}.ts、config/index.ts、.env.example、src/services/user-data/cloud/backendHttpClient.ts、src/services/user-data/sync/userDataSyncService.ts、src/services/custom-pet/customPetService.ts、src/types/、相关 tests/unit。

- [x] API 和资源 base URL 配置与类型声明；Taro.login/request/uploadFile 客户端处理认证、超时、错误及 token 失效。
- [x] 保留现有 repository 返回契约，同步启用依据 API 配置而非云环境，服务失败不清空本地数据。
- [x] 宠物上传/删除及全部 action 切 HTTP，公共图片/音频/atlas 按版本路径，旧 cloud:// 和永久 URL 缓存切换。
- [x] 测试没有 wx.cloud 时 HTTP 登录/同步正常；失败恢复、缓存换源和上传权限流程。
- [x] 完整 npm run verify、build:weapp、build:h5；限定文件提交。

## Task 5：部署与最终审核验收

Files: backend/Dockerfile、compose.yaml、backend/.dockerignore、docs/backend-migration.md、docs/backend-acceptance.md、README.md。

- [x] 提供本地启动、生产配置验证、TLS 反代、健康检查、持久化卷及自动启动方案。
- [x] 提供服务器采购后部署步骤、合法域名与备案、微信凭据配置、最终增量导出、导入核对、切换与回滚。
- [x] 当前模型审查全部 diff；问题由 Luna 修复，复查真实恢复数据和全部测试/构建。
- [x] 用真实导出恢复 PostgreSQL，HTTP 启动，验证身份隔离、数据持久化、文件可读及未配置 AI 不扣费。
- [x] 验收报告区分真实云端备份、本地 API、模拟身份、微信真实登录、开发者工具/真机、Docker 实际执行和云端上线。
- [x] 只有所有可执行交付和证据完成才标记目标完成；外部凭据或设备缺失明确记录阻塞。

## Ledger

- 2026-10-07 用户确认设计和源环境；云端 env detail 返回 NORMAL。
- 基线：65 suites / 465 tests，verify 和 build:weapp 通过；PostgreSQL 5432 接受连接，Docker 当前不在 PATH。
- Task 1：完成，提交 c629caa，当前模型审核通过。两份私有备份均验证：5 集合 / 73 文档 / 280 对象 / 22 配置项，62940 文件 / 525255297 字节，错误 0。当前模型独立执行 verify，并核对 7 个下载云函数入口与仓库相同。源数据为导出窗口而非原子快照；正式切换前应再次导出。
- Task 2：完成，提交 83c0856。当前模型独立核对真实恢复：73 条原始 JSON 完全一致，40 个历史快照解码后兼容，280 个映射文件大小与 SHA-256 全部一致且权限 0600；真实 HTTP 验证认证、隔离、误清空保护及重启后的合成验收数据持久化。
- Task 3：完成，提交 4a6cb3e。文件、旧宠物、外部提供方契约和持久化 worker 已实现；审核问题由 Luna xhigh 修复。最终独立 PostgreSQL 测试 78 项全部通过；实际 HTTP 核对 123 个公开资源及 8 张旧宠物签名动作图，过期签名拒绝，未配置 AI 不扣积分。
- Task 4：完成，主要提交 f4101cc，后续 H5 音频与开发身份构建隔离修复也已提交。最终 npm run verify 通过：68 套件 / 487 测试及类型、lint、格式、资源与密钥检查全部通过；最终 build:weapp、build:h5 通过，真实 H5 浏览器联调通过。
- Task 5：完成，部署材料提交 f4c3ace、0b6a016、75e8e4f。真实备份、本地恢复、API/worker/H5、集成审核和可执行验收已完成，详细证据见 docs/backend-acceptance.md。Docker 未安装，真实微信登录、真机和云端上线未执行；这些后续部署验证边界明确记录，不冒充已验收。正式切换前仍须冻结旧写入并在 10 月 9 日到期前完成最终导出。
- Ruling: 数据与资源完整性独立于云环境配置备份可获取性。仅当数据计数、对象清单和实际文件哈希均通过时允许恢复；规则、索引或云函数配置导出错误必须保留并报告，不将其伪报完整，也不因此阻断已完整保存的用户数据恢复。原因：API 权限或 CLI 支持差异不应阻止抢救到期前数据；若错误分类不严，会导入不完整数据，因此恢复工具必须明确区分错误阶段。
- 真实数据审核：40 个用户快照的文档 ID、openid 和 snapshot.openid 一致，包含 482 条训练记录、11 只宠物。Mgo 导出的 schemaVersion、余额、分数等含 `$numberInt` Extended JSON 包装；禁止直接将这种原文返回前端或参与余额计算，业务读取必须规范解码，源备份和原始集合文档仍保留。
