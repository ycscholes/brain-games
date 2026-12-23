> 历史记录。本文的环境、发布命令和云端路径已过期。当前操作以[阿里云 ECS 发布说明](../../../asset-backups/aliyun-images/README.md)为准。

# 微信云开发迁出设计

日期：2026-10-07。状态：用户已确认推荐方案、AI 未配置时不扣费且禁用新生成，以及导出环境。

## 目标和交付边界

在普通分支 `codex/fastapi-backend-migration` 完成云端数据本地备份、FastAPI API、前端 HTTP 接入、本地运行和后续云端部署材料。当前模型负责计划和验收；所有实现代码及测试由 GPT-6-Luna、xhigh 编写。不删除或更新源云环境，不提交用户数据、密钥或无关文件。不改变游戏计分和共享积分管道。

## 已核查的现状

- 开发和生产配置均使用 `<legacy-env-id>`，导出前等待用户确认。
- 用户快照保存在 `xiaoyuyuan_user_snapshots`；宠物系统使用 `custom_pet_jobs`、`custom_pet_entitlements`、`custom_pet_assets`。需要枚举实际云端集合，不能只导出代码中这四项。
- 云函数涉及 login、getUserData、syncUserData、customPetApi、customPetWorker、customPetRecovery、customPetImageGenerator。
- 前端不仅有 callFunction，还依赖 uploadFile、deleteFile、临时 URL、公共 CDN URL 和云环境启用判断。
- 图片和音频本地备份校验已通过，但不能据此证明动态上传图片或云端历史资源已完整备份。
- 本机有 Python 3.14.5 和 PostgreSQL 18 安装路径；当前 PATH 没有 Docker，容器运行须单独核验，不能仅凭 Dockerfile 声称已验证。
- 未跟踪的 app icon、output/official-account/hidato 和 memory-challenge 不纳入任务提交。

## 方案选择

推荐 FastAPI + PostgreSQL + 独立持久化文件目录，前端采用配置化 API 和静态资源地址。Docker Compose 描述云端运行方式，本地可通过 Python 虚拟环境和隔离 PostgreSQL 实例运行。数据库使用 JSON 数据保留现有快照结构，避免同时重写业务模型。

备选 SQLite 适合单机低并发，但部署扩展与并发写入受限；继续改用另一托管后端与用户自主控制服务的目标不符。

## 备份与恢复

先执行只读导出：枚举集合、逐页读取全部文档、记录导出前后数量、导出时间、源环境、分页结果和错误。云存储枚举完整对象清单，下载动态上传、生成资源、音频和缺少的静态资源；现有备份按云路径映射核对。保存云函数代码、规则、索引和触发器的可获取配置，敏感环境变量单独保护。

备份放在 Git 忽略的独立目录，包含原始数据、对象路径映射、SHA-256 清单和完整性报告。失败或分页截断必须标为未完成。导入先 dry-run，验证格式、身份和资源引用；默认拒绝覆盖非空目标。实测恢复后核对各集合记录数、OPENID、训练记录、宠物余额和资源哈希。正式切换前再次导出增量并记录截止时刻，避免第一次导出后的数据丢失。

## API 与身份

现有客户端契约清单（实现和验收需要逐项保留）：

| 入口 | 请求/响应 | 迁移验证重点 |
| --- | --- | --- |
| login | 无业务数据 → `{openid}` | 原 AppID 的 OPENID，服务端签发 token，生产禁用模拟身份 |
| getUserData | 认证用户 → `{snapshot: object 或 null}` | 新用户返回 null，读取只属于当前用户 |
| syncUserData | `{snapshot}` → `{updatedAt}` | 当前 repository 使用 `result.result.updatedAt`，HTTP 接入同时修改调用层或保留包装 |
| 明确清空 | `{snapshot, action: clearProductData, confirmDestructiveSync: true}` | 仅明确动作允许清空，普通同步误清空拒绝 |
| createUploadIntent | `{action}` → `{jobId, cloudPath, maxBytes}` | AI 未配置不预留积分，上传位置绑定用户和任务 |
| submit | `{action, jobId, sourceFileId}` → `{task, snapshot}` | 所有权、额度、300 积分预留和重复请求幂等 |
| getStatus | `{action}` → 现有状态响应 | 导入任务可读，内部错误不泄漏凭据 |
| reroll | `{action, jobId}` → `{task}` | 事务和恢复语义，不因服务不可用重复扣费 |
| adopt | `{action, jobId, name}` → 现有领养响应 | 使用已生成资源，不能通过同步伪造自定义宠物 |
| cancel/delete | 任务或资源 ID → 现有状态/快照 | 余额释放、拥有者校验、删除任务恢复 |
| getAssetUrls | `{action, assetId, moods}` → `{assetId, urls: {mood: {url, maxAge}}}` | 四动作完整、旧 fileID 映射、签名 URL 有效期 |

宠物 API 的外层响应为 `{ok, data, error}`；业务异常既要保持可理解提示，也必须正确表达 HTTP 认证和服务不可用状态。后台 worker/recovery 是内部任务执行能力，不能暴露无需授权的公共接口。

保留 login/getUserData/syncUserData 和宠物 action 的响应契约，以减少页面修改。微信端调用 wx.login/Taro.login，由 FastAPI 服务端使用 jscode2session 获取同一 AppID 的 OPENID，再签发有有效期的 Bearer token。服务端身份为唯一用户依据，客户端提交的 openid 不能用于授权。AppSecret 只放后端环境变量。开发测试身份必须显式启用，生产配置禁止启用。

快照同步保留现有误清空保护、自定义宠物合并、预留余额保护和明确清除确认语义；事务覆盖并发更新。校验请求大小、结构和数值，认证失败、超时和服务不可用保留本地数据，并提供可理解的提示。前端同步启用依据 API 配置，不再依赖 CLOUD_ENV_ID。

## 文件与自定义宠物

静态资源按现有 assets 版本路径提供 HTTP URL，API 地址与资源地址分开配置。迁移旧 cloud:// 引用，更新缓存版本，检查图片、音频和 vehicle atlas 均不依赖原域名。公开静态图片可公开读取；用户源图采用认证授权，不通过公开根目录暴露。上传限制 4MB，验证实际格式、目录穿越和所属用户；删除也需要所属用户授权。

保留已生成宠物及其四种动作资源、任务和权益。新生成使用可配置的外部 AI 服务契约，任务持久化且能恢复、重试、取消。没有配置新 AI 时明确禁用新生成，不创建扣费预留；不能以复制源图或固定图冒充 AI 成功。用户需确认这种降级行为，或指定现在必须接通的 AI 服务。

## 部署与运行

提供后端依赖锁定、.env.example、启动命令、健康检查、Dockerfile 和 Compose、数据库及文件持久化卷、备份恢复命令。生产启动验证密钥、微信 AppID/AppSecret、数据库及公开 HTTPS 地址；提供反向代理/TLS、小程序 request/uploadFile/downloadFile 合法域名和必要备案说明。日志避免打印凭据、用户快照和源图地址。准备上线与回滚步骤，购买服务器后只需配置部署参数；本次不声称云端上线完成。

## 验收标准

1. 真实云端数据和文件导出有可复核数量、哈希及错误清单；离线恢复测试成功。
2. FastAPI 本地真实启动，登录、拉取、同步、误覆盖拒绝、用户隔离、持久化、文件读写及未配置 AI 不扣积分均有测试。
3. 前端 HTTP 客户端、缓存切换及同步保留行为测试通过，无 API/资源运行路径依赖 wx.cloud。
4. 完整 Jest、typecheck、lint、格式检查、图片/音频校验、secrets:check、build:weapp 和 diff 检查通过；H5 构建和本地 API 联调单独报告。
5. 检查 Docker 配置并报告是否实际运行；模拟登录、微信真实登录、开发者工具和真机证据分别标注。
6. 当前模型审核全部改动及恢复证据，问题交回指定编码模型修正，验收后只提交任务相关文件。

官方文档参考：
- https://fastapi.tiangolo.com/deployment/docker/
- https://fastapi.tiangolo.com/tutorial/testing/
- https://docs.cloudbase.net/cli-v1/storage

当前会话没有 Context7 callable 工具，已按本地 CLI --help 和官方文档核查；不能声称已执行 Context7 查询。
