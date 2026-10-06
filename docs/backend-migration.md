# 微信云开发迁出

## 只读云端备份

在项目根目录运行：

```bash
node scripts/export-cloudbase.mjs --env-id brain-game-6gtx0hei4de22731
node scripts/verify-cloudbase-backup.mjs tmp/cloudbase-export/<timestamp>
```

导出工具只调用 CloudBase 查询、清单、详情与下载命令，不会写入源环境。每次输出到独立时间戳目录；目标已存在时拒绝覆盖。目录和子目录权限为 `0700`，文件权限为 `0600`。备份目录已加入 Git 忽略规则，包含云函数环境变量的配置文件只能留在受保护的本机备份中。

导出会先枚举全部 NoSQL 集合并逐集合读取文档，查询按 `_id` 排序分页；保留原始文档字段、`_id` 和 `OPENID`。每个集合记录导出前数量、导出文档数、导出后数量、页数和状态。CloudBase Storage 清单由 CLI 使用分页标记完整遍历；工具下载每个列出的对象，并在导出前后比较对象 key、大小、ETag 和修改时间。所有对象路径保留在 manifest 中，落盘路径使用逐段 URL 编码并拒绝路径穿越。

集合 NDJSON 保留 CloudBase CLI 的扩展 JSON（EJSON）表示；BSON 数值、日期等值可能序列化成带 `$numberInt`、`$date` 等标记的对象。恢复程序需按 EJSON 解码并映射业务类型，不能把原始 NDJSON 直接当作前端 API 的普通 JSON 响应。

可读配置包括集合索引、集合权限、Storage 权限与规则，以及所有已部署云函数的详情、触发器字段和可下载代码。函数详情可能包含环境变量，因此也按私密数据保护。配置导出缺项单独记录在 `configurationErrors`，并令 `archiveComplete` 为 `false`；只要集合、对象与哈希校验完整，`verify-cloudbase-backup.mjs` 仍会以 `valid: true` 确认核心数据可供恢复。集合、对象、分页或哈希不完整会令核心备份校验失败。

输出目录结构：

```text
<timestamp>/
  manifest.json                 集合、对象、配置、计数、时间窗和完整性状态
  report.json                   聚合计数与错误摘要
  sha256.json                   所有数据、对象和配置文件的 SHA-256 与字节数
  database/collections/*.ndjson 每行一份原始集合文档
  database/...                  集合索引与权限配置
  storage/...                   按 CloudBase key 映射的完整对象
  configuration/...             Storage 与云函数配置
  functions/...                 可下载的云函数源码
```

此导出不是数据库原子快照：源环境在读取期间仍可写入。导出前后计数和对象元数据用于发现变化，但不能证明读窗口内没有等量更新。正式切换前应再次执行导出并记录截止时间。恢复时以 manifest 中的相对 `file` 路径、对象 `cloudPath` 映射和逐文件 SHA-256 为依据；失败记录在 `manifest.json` 与 `report.json` 中。
