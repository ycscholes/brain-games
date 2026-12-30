# Cici的脑部锻炼

Cici的脑部锻炼是一个基于 Taro 和 React 的跨端脑力训练项目，支持微信小程序、桌面浏览器和手机浏览器。项目通过短时小游戏训练计算、工作记忆、抑制控制、视觉追踪、规律推理和空间推理，并用统一的训练记录与宠物积分系统连接长期使用体验。

## 游戏清单

首页精选前 8 款，全部游戏另含追踪任务、逆向猜拳、帐篷营地、网络回路和环线谜踪。游戏大闯关单独展示。

| 游戏 | 训练方向 | 路由 | 说明 |
| --- | --- | --- | --- |
| 速算挑战 | 计算速度与准确性 | `/pages/mental-math/index` | [游戏说明](miniprogram/src/pages/mental-math/README.md) |
| 顺序记忆 | 数字广度与星链回响 | `/pages/digit-span/index` | [游戏说明](miniprogram/src/pages/digit-span/README.md) |
| 24 点 | 算术组合 | `/pages/twenty-four/index` | [游戏说明](miniprogram/src/pages/twenty-four/README.md) |
| 连数迷阵 | 逻辑路径 | `/pages/hidato/index` | — |
| 翻灯电台 | 步骤规划 | `/pages/flip-lights/index` | — |
| 车阵突围 | 空间规划 | `/pages/traffic-escape/index` | — |
| 奇趣记忆 | N-Back 图形记忆 | `/pages/memory-challenge/index` | [游戏说明](miniprogram/src/pages/memory-challenge/README.md) |
| 农场清点 | 选择性计数与动态计数 | `/pages/bird-count/index` | [游戏说明](miniprogram/src/pages/bird-count/README.md) |
| 追踪任务 | 多目标视觉追踪 | `/pages/multiple-object-tracking/index` | [游戏说明](miniprogram/src/pages/multiple-object-tracking/README.md) |
| 逆向猜拳 | 抑制控制与反应 | `/pages/rock-paper-scissors/index` | [游戏说明](miniprogram/src/pages/rock-paper-scissors/README.md) |
| 帐篷营地 | 约束推理 | `/pages/tents-camp/index` | — |
| 网络回路 | 网络规划 | `/pages/netwalk/index` | — |
| 环线谜踪 | 单环约束推理 | `/pages/loop-line/index` | — |
| 游戏大闯关 | 综合训练 | `/pages/game-gauntlet/index` | — |

[星链回响](miniprogram/src/pages/number-order/README.md)已并入顺序记忆，保留独立成绩和分享兼容入口。找规律、删数求和、旋影辨形和词语拼盘保留源码与历史记录，不注册页面。音符小探险和颜色陷阱已移除，历史成绩仍可查看。

`/pages/head-count/index` 是农场清点中“农场进出”模式的[兼容路由](miniprogram/src/pages/head-count/README.md)，不作为独立公开目录游戏列出。

## 核心系统

- 首页：游戏分类、搜索、训练摘要、推荐游戏和宠物入口。
- 训练记录：统一保存游戏、分数、积分、难度、模式、时长和完成状态。
- 宠物小院：使用训练积分领养和喂养宠物，详见[宠物模块说明](miniprogram/src/pages/pet/README.md)。
- 云同步：本地数据通过 FastAPI HTTP 服务同步用户快照；失败时保留本地数据。
- 远程素材：宠物、食物、音频和车辆图集由后端按版本化 `/assets/` 路径提供；用户上传文件仍按身份授权。

积分换算、难度倍率、单局上限和宠物经济的权威规则见 [docs/points-economy.md](docs/points-economy.md)。

## 技术栈

- Taro 4
- React 18
- TypeScript 5
- SCSS、Tailwind CSS、weapp-tailwindcss
- Jest
- FastAPI、PostgreSQL JSONB 和独立持久任务 worker
- 线上环境使用阿里云 ECS、FastAPI、独立 worker、PostgreSQL 和 Nginx
- 腾讯 AIArt 图生图（AI 自定义宠物）

运行环境要求 Node.js 22，版本记录在 `miniprogram/.nvmrc`。

## 项目结构

```text
backend/                      FastAPI、PostgreSQL、文件访问和持久任务 worker
miniprogram/                  独立小程序工程；npm 命令在此目录执行
miniprogram/src/pages/        Taro 路由入口、游戏实现及对应说明
miniprogram/src/services/     本地数据仓库、事件通知和 HTTP 云同步
miniprogram/config/           小程序构建配置与远程素材清单
miniprogram/tests/            小程序单元测试与题库认证
legacy/                       历史快照工具与旧实现，仅供恢复及兼容测试
scripts/                      仓库级检查和阿里云资源发布工具
docs/                         长期维护的全局规则和候选池
asset-backups/                远程图片与音频的 Git 源文件备份
compose.yaml                  后端部署配置（从仓库根目录执行）
```

微信开发者工具导入 `miniprogram/`，构建产物位于 `miniprogram/dist/`。根目录不提供 npm 转发入口。

真实微信小程序 AppID 保存在 Git 忽略的 `miniprogram/project.private.config.json` 中，使用顶层 `appid` 字段。仓库中的 `miniprogram/project.config.json` 使用 `touristappid`。

## 环境配置

安装依赖前切换到 Node.js 22：

```bash
cd miniprogram
nvm use
npm install
```

复制 `miniprogram/.env.example` 为 `miniprogram/.env.development.local`、`miniprogram/.env.production.local` 或 `miniprogram/.env.test.local`，再按目标环境填写：

- `TARO_API_BASE_URL`：FastAPI 服务的基础 HTTPS 地址
- `TARO_ASSET_BASE_URL`：静态素材服务的基础地址；未单独使用 CDN 时与 API 地址相同
- `TARO_DEV_IDENTITY`：仅供本地 H5 使用，生产构建会忽略

后端运行变量、开发身份开关和微信 AppSecret 只配置在被 Git 忽略的 `backend/.env`。不要在小程序配置、文档或提交中加入 `WECHAT_APP_SECRET`、JWT 密钥或数据库口令。当前未配置外部 AI 服务时，新建宠物生成返回服务不可用且不扣积分；已保存宠物仍可预览、领养和取消。

微信小程序 App ID 写入被忽略的 `miniprogram/project.private.config.json`。提交前运行 `npm run secrets:check`；本地提交钩子和 GitHub Actions 会重复执行检查。

## 开发命令

以下命令全部在 `miniprogram/` 执行。

```bash
npm run dev:weapp       # 微信小程序监听构建
npm run dev:h5          # H5 监听构建
npm run build:weapp     # 仅生成微信小程序构建产物，不是真机证据
npm run build:h5        # H5 生产构建
npm run lint            # ESLint 与项目规则检查
npm run typecheck       # TypeScript 类型检查
npm test                # 默认快速确定性测试（排除认证套件）
npm run test:puzzle-certification # 车阵突围完整题库认证（按触发条件运行）
npm run verify          # 快速测试、类型、lint、素材、音频、密钥与 diff 检查
npm run assets:check    # 检查阿里云图片源文件
```

小程序输出到 `miniprogram/dist/`。网页生产构建输出到 `miniprogram/dist-web/games/`，将该目录发布到 HTTPS 站点的 `/games/`，保留目录层级。官网 `website/index.html` 已链接到游戏大厅。使用哈希路由，刷新子页面时服务器只需提供 `/games/index.html` 及其静态资源。

网页、TapTap 和微信小程序共用 `miniprogram/src/pages/index/index.tsx` 和全部游戏页面。H5 使用本地存储，未启用微信登录、跨端同步或自动背景音乐。普通网页从同源 `/assets/` 加载资源，发布时仅上传 `games/`，沿用源站现有素材。

### 双平台发布

先提交本次改动，从 `miniprogram/` 运行 `npm run verify`，再使用同一 Git 提交构建和上传两个平台。修改 Traffic Escape 题库时，同时运行 `npm run test:puzzle-certification`。

```bash
bash scripts/release.sh build
bash scripts/release.sh wechat 1.0.7 '交通逃脱关卡与操作更新'
TAPTAP_DEV_ID=613566 TAPTAP_APP_ID=1237546 bash scripts/release.sh taptap
```

- `build` 只生成本地产物。两个上传子命令各自重新构建。微信版本号以后台版本列表为准，上传备注会附上 Git 提交号。
- 微信上传使用已登录的微信开发者工具，首次需要启用服务端口。可通过 `WECHAT_DEVTOOLS_CLI` 指定安装位置。上传后进入[微信公众平台](https://mp.weixin.qq.com/)的版本管理，核对版本和备注，提交审核。审核通过后点击发布并核对线上版本。
- TapTap 上传使用[官方 CLI](https://developer.taptap.cn/v3/cli/)，首次运行 `taptap-cli auth login` 授权。可通过 `TAPTAP_CLI` 指定 CLI 路径。上传后记录返回的 H5 版本 ID，在[项目后台](https://developer.taptap.cn/v3/613566/app/1237546/store/update)扫码自测、绑定该版本为主包，核对审核资料和上线安排后提审，再按选定的上线方式核对正式版本。

### TapTap 竖屏 H5

从 `miniprogram/` 运行 `npm run build:taptap`（需 zip、unzip）。生成 `dist-taptap/brain-h5.zip`，仅含一个 `game/` 目录。构建使用相对路径，并按 `config/remote-assets.json` 和公开资源清单复制图像与音效，不改写普通网页和微信构建。运行 `python3 -m http.server 8080 --bind 127.0.0.1 -d dist-taptap`，访问 `http://127.0.0.1:8080/game/index.html` 检查首页、宠物、游戏和训练记录。上传时选择 H5 包、竖屏，核对版本 ID 后提审。

生产静态资源由阿里云 ECS 上的 Nginx 提供。历史导出工具只用于迁移恢复。

宠物素材使用 `miniprogram/config/remote-assets.json` 中的版本化目录。替换图片时应提升版本号并上传到新目录，不要覆盖线上同一路径文件，以避免 CDN 和客户端继续使用旧缓存。

本地 FastAPI、恢复、Compose 部署、健康检查和切换步骤见[后端运行与迁移指南](docs/backend-migration.md)及[后端 README](backend/README.md)。生产 API 必须通过外部 HTTPS 反向代理提供；小程序平台的 request、uploadFile 和 downloadFile 域名需配置为已备案且合法的 HTTPS 域名。

提交代码前至少运行与改动相关的检查。项目禁止显式 `any`，异步调用需要遵守项目规则校验器的错误处理约束。

## 数据与积分

游戏结束时使用统一流程：

1. `getAwardedPoints()` 根据游戏分数、基础转换率和难度计算宠物积分。
2. `addPointsToPet()` 将同一口径的积分写入宠物余额。
3. `recordTrainingSession()` 保存训练记录。

普通难度单局最多 40 积分，困难难度使用 1.5 倍倍率且最多 60 积分。页面不得自行实现积分倍率或封顶逻辑。

本地数据由 `miniprogram/src/services/user-data/` 统一汇总并同步。清除产品数据、兼容旧存储键和训练 ID 别名的逻辑集中在 `miniprogram/src/utils/trainingStorage.ts`。

## 远程图片

会显著增加小程序包体的宠物、食物和复用图片源文件存放在 `asset-backups/aliyun-images/`，运行时通过 `miniprogram/src/config/remoteAssets.ts` 请求后端的版本化 `/assets/` 路径。`assets:check` 检查仓库副本；本地检查不会上传或发布素材。

新增或替换图片时：

1. 遵循 [图片生成与验收流程](docs/superpowers/generation/image-gen-asset-workflow.md)。
2. 更新 `asset-backups/aliyun-images/` 下的源文件。
3. 运行 `npm run assets:check`。
4. 按[阿里云静态图片发布说明](asset-backups/aliyun-images/README.md)将版本化文件部署到 ECS。使用 `npm run assets:upload -- --dry-run` 预览，并用 `npm run assets:verify` 核验线上文件。

## 文档维护

- 根 README 负责项目总览与开发入口。
- [架构指南](docs/architecture.md)是新 GPT session 的架构、生命周期和验证证据入口。
- [后端迁移指南](docs/backend-migration.md)记录备份、恢复、本地运行、独立部署和回滚步骤。
- [游戏模块契约](docs/game-module-contract.md)规定 route registration、gameCatalog、share metadata、pure logic、tests、points economy、gauntlet 和 result surface。
- [验证与题库认证](docs/verification.md)记录默认测试、认证触发条件和证据边界。
- [仓库清理清单](docs/repository-cleanup.md)记录仍有外部所有者的保留项和已完成的清理证据；Task 11 不删除其中的保留项。
- 每个游戏目录的 README 是该游戏当前规则的唯一说明。
- [积分系统](docs/points-economy.md)维护跨游戏奖励规则。
- [游戏候选池](docs/game-candidate-pool.md)只记录尚未实现的候选方向。
- 已落地的临时设计稿和实施计划不长期保留；当前代码、测试和长期规则文档优先。
