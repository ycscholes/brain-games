# 宠物小院

## 模块目标

宠物小院承接脑力训练的长期奖励循环。玩家通过游戏获得积分，用积分领养和喂养宠物，并在首页与农场类游戏中看到自己的伙伴。

## 数据模型

支持小猫、小狗、小兔、小熊、熊猫、守宫和小乌龟。每只宠物保存名称、皮肤、状态、饱食度、等级、经验、创建时间、最后更新时间和离开时间。存储根对象还包含当前宠物、积分余额和领养数量。

宠物状态包括：

- `alive`：状态正常。
- `hungry`：饱食度较低。
- `dead`：饱食度归零超过 24 小时后离开，不能继续喂食或互动。

## 领养与切换

第一只宠物免费，后续每只需要 50 积分。领养时必须输入名称并选择皮肤。已领养宠物可以在选择弹窗中切换为当前伙伴，离开的宠物仍保留记录和纪念状态。

用户也可以上传一张单只宠物图片生成 AI 自定义宠物。服务端冻结 300 积分，生成 `idle/feed/cuddle/hungry` 四张私有图片，确认领养后才结算积分；最终技术失败、预览前取消或主动放弃会退回积分。每个用户最多成功生成 10 次自定义宠物，生成出首个完整预览后计 1 次；同一预览结果的重做次数暂不限制。同一用户同一时间仍只能存在一个活动生成任务，避免并发任务覆盖资格与积分冻结记录。自定义宠物可永久删除，删除后仍可重新发起新的自定义宠物生成，直到累计成功生成次数达到 10 次。

## 喂食与饱食

满饱食度为 100，约 3 天自然衰减至 0。归零后继续经过 24 小时会转为离开状态。

每种宠物配置三档食物：

| 档位 | 价格 | 恢复饱食 |
| --- | ---: | ---: |
| 小份公共食物 | 5 | 8 |
| 中份公共食物 | 10 | 16 |
| 宠物专属食物 | 20 | 32 |

公共食物可以跨宠物复用，最高档是各皮肤的专属奖励。详细经济规则以 [积分系统文档](../../../../docs/points-economy.md) 为准。

## 舞台与反馈

主页面使用全屏小院舞台：顶部展示名称、状态、饱食度和积分，中部展示当前宠物与状态气泡，底部提供喂食、互动、切换和领养操作。

喂食、抚摸和切换会触发短时动作与文字反馈。新操作可以覆盖旧反馈定时器。离开的宠物不会触发正向喂食或抚摸反馈。

## 图片与远程素材

宠物和食物图片按 `config/remote-assets.json` 中的版本路径，通过配置的 HTTP 素材地址加载；本地后端从 `DATA_DIR/storage/` 提供这些公开素材。仓库源文件存放在 `asset-backups/cloudbase-images/`，该目录是备份，不是运行时素材来源。

`PetSprite` 对标准宠物素材使用版本化 HTTP 地址；后端为公开素材设置一年期 immutable 缓存，因此替换素材必须使用新版本路径。自定义宠物素材使用已认证 API 返回的短期签名 URL，客户端按有效期缓存并在过期后刷新。图片加载失败时按重试间隔重新加载，超过次数后保留固定尺寸占位，不回退到本地宠物图片或 emoji，以避免增加小程序包体。

自定义宠物只保存 `customAssetId`，四状态文件保存在后端 `DATA_DIR/storage/` 的用户私有路径中。客户端通过 `customPetApi` 按已认证的后端身份获取短期签名 URL，并在本地按有效期缓存；首页、小院、宠物速数和奇趣记忆都通过同一资产引用加载。界面显示“AI 生成”标识，PNG 元数据和后端资源记录也保存 AI 生成标记。

素材路径通过 `config/remote-assets.json` 版本化。替换图片时提升版本并将素材发布到新的后端素材路径，禁止覆盖现有版本路径。

标准宠物与食物素材使用 `TARO_ASSET_BASE_URL` 和清单中的版本化 HTTP 路径。私有自定义宠物图片由后端返回短期签名 URL；客户端按服务端 `maxAge` 提前一分钟刷新缓存（最多缓存 50 分钟），图片加载失败时重新请求地址。

生成素材时遵循[图片生成与验收流程](../../../../docs/superpowers/generation/image-gen-asset-workflow.md)中的生成和图像检查要求；该文档里的 CloudBase 存储步骤只适用于旧版部署。当前后端通过 `/assets/{path}` 查找 `storage_objects` 索引，并读取 `DATA_DIR/storage/objects/` 下的文件。本仓库没有面向当前 FastAPI 素材存储的发布命令。

### 旧版 CloudBase 素材工具

`npm run assets:check` 和 `npm run assets:upload` 只检查仓库中的 CloudBase 备份素材并上传到 CloudBase Storage。它们仅用于维护旧版 CloudBase 部署，不会更新当前 HTTP 后端素材；不要将其作为当前版本的素材替换步骤。

## 积分与同步

游戏奖励只能通过 `getAwardedPoints()` 和 `addPointsToPet()` 进入宠物余额。领养和喂食消费由 `src/utils/petStorage.ts` 处理，并触发用户数据变更通知；数据先写入本地存储，再由同步服务备份到配置的 HTTP 后端。

## 实现与测试

- `types.ts`：宠物、食物和饱食参数。
- `index.tsx`：小院交互、弹窗、舞台和反馈。
- `components/PetSprite/`：远程宠物图片、动作状态和占位。
- `components/CustomPetFlow/`：上传、生成进度、预览、重做、领养和取消。
- `src/services/custom-pet/`：认证 HTTP API、私有图片 URL 与缓存。
- `backend/app/custom_pets.py` 和 `backend/app/files.py`：后端身份验证、资格与积分结算、领养事务，以及自定义宠物图片的签名访问。
- `backend/app/worker.py`：领取持久化生成任务、调用生图服务、处理图片并将结果写入私有文件存储。
- `src/utils/petStorage.ts`：领养、喂食、状态更新和积分余额。
- `tests/unit/petStorage.test.ts`：宠物状态与消费。
- `tests/unit/petFoodConfig.test.ts`：食物配置。
- `tests/unit/remoteAssets.test.ts`：远程地址解析。
- `tests/unit/customPetService.test.ts`：私有图片 URL 缓存。
- `tests/unit/customPetDomain.test.js`：任务状态和错误分类。

### 历史 CloudBase 生图云函数验收

> **历史 CloudBase 流程示例：**下面的 `wx.cloud.callFunction` 只用于理解旧云函数 `customPetImageGenerator`，不是当前 FastAPI 后端的调用方式。迁移后的 API、独立 worker 和备份切换流程见[后端迁移说明](../../../../docs/backend-migration.md)；外部生图接口必须遵守[AI provider contract](../../../../backend/AI_PROVIDER_CONTRACT.md)。

仅在维护旧 CloudBase 部署时，可单独验证 `customPetImageGenerator`：

```js
wx.cloud.callFunction({
  name: "customPetImageGenerator",
  data: {
    prompt: "一只可爱的猫咪在阳光下玩耍",
    referenceImageUrl: "https://example.com/source.jpg",
    poseImageUrl: "https://example.com/pose-sheet.png",
  },
  success: (res) => {
    const result = res.result;
    if (result.success) {
      console.log("图片URL:", result.imageUrl);
      console.log("优化后的提示词:", result.revised_prompt);
      console.log("注意: 图片URL有效期为24小时");
    } else {
      console.error("生成失败:", result.code, result.message);
    }
  },
});
```

旧版 CloudBase 流程不会直接保存这个 24 小时 URL；历史 `customPetWorker` 会下载该 URL、透明化处理，并上传到用户私有 CloudBase Storage 路径后再进入预览/领养流程。当前 FastAPI 后端使用独立 worker 和本地文件存储，详见[后端迁移说明](../../../../docs/backend-migration.md)。
