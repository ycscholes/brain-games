# AI 生图服务商对接方案（自定义宠物四状态图）

> 核验时点：2026-12-26。价格与免费额度均为各服务商官网/官方文档当期公开口径，活动价以控制台实时展示为准。
> 适用范围：**用户运行时**的自定义宠物图片生成。开发期项目静态素材仍按 `AGENTS.md` 与 `docs/superpowers/generation/image-gen-asset-workflow.md` 使用内置 `image_gen`，不在本方案替换范围内（与 `docs/superpowers/specs/2026-06-14-custom-ai-pet-design.md` §4.3 的分工一致）。

## 0. 结论（TL;DR）

| 项 | 结论 |
|---|---|
| **主服务商** | 火山方舟（即梦 / Seedream）`Doubao-Seedream-5.0-flash-260915` |
| **主服务商价格** | 输入参考图 **免费**，输出 **¥0.12/张**；新用户**每个图像模型各送 200 张**免费额度 |
| **效果升级档** | `Doubao-Seedream-5.5`（`doubao-seedream-5-5-261028`）：输入 ¥0.05 + 输出 ¥0.13 起（1K/1.5K）、¥0.23（2K 方图）；同样 200 张免费；原生 RGBA + 100 轮多轮编辑一致性；限流 50 IPM |
| **免费额度叠加** | 腾讯混元「图像风格化(图生图)」50 次免费 + 阿里云百炼 Wan2.6-image 50 张 / Qwen-Image 100 张免费（90 天） |
| **单只成本（付费后）** | 4 状态 = 4 次调用 → **¥0.40–0.48/只**（混元极速图生图 / Seedream 5.0 flash）；含 1 次整套重做 ¥0.79–0.96/只 |
| **关键取舍** | 智谱 CogView-3-Flash、硅基流动 Kolors 虽为长期免费，但**只支持文生图、无参考图输入**，无法从用户宠物照片保持身份特征，只能用于开发期 prompt 调试 |

**为什么是 Seedream 而不是"纯免费模型"**：本项目的核心链路是「用户上传宠物照片 → 提取身份特征 → 派生 4 个动作状态 → 768×768 RGBA 透明精灵」，每一次调用都是**图生图 + 身份一致性**，且对透明底和水彩绘本风格有硬性要求。免费文生图模型做不到身份锚定，硬用会导致宠物"换了一只"。

---

## 1. 项目侧硬约束（决定选型）

来源：`backend/AI_PROVIDER_CONTRACT.md`、`backend/app/ai_provider.py`、`backend/app/worker.py`、`docs/points-economy.md`、`docs/superpowers/generation/image-gen-asset-workflow.md`。

| 约束 | 要求 | 对服务商的影响 |
|---|---|---|
| 调用粒度 | Worker **一次只请求 1 个 mood**，`moods ⊆ {idle, feed, cuddle, hungry}`；一只成功宠物 = **4 次调用** | 必须支持按图生图逐张生成，不能只靠"一次出组图" |
| 幂等 | 请求带 `Idempotency-Key`（由 `jobId + candidateVersion + moods` 哈希得到），要求 provider 去重与计费去重 | 第三方 API 不认这个 key → **必须自建适配层**做幂等缓存 |
| 输入 | `sourceImageBase64` + `traits` + `speciesLabel` | 必须支持**图片输入（图生图/参考图）** |
| 输出 | `images[mood]` = **768×768 RGBA PNG** base64，四角透明、无投影/文字/边框/水印 | 优先原生透明底，否则色键去背 + 校验 |
| 响应 | 单次 HTTP 超时 60s（`AI_PROVIDER_TIMEOUT_SECONDS`），响应体 ≤16 MiB，禁止 3xx 跳转 | 生成耗时应稳定 <60s；URL 图片需服务端下载后内联返回 |
| 经济口径 | 300 宠物积分/次，每用户最多成功生成 **10 次**，测试阶段整套重做次数暂不限 | 重做不限次是成本敞口，需预算告警（见 §5） |
| 风格 | 柔和绘本水彩、单只全身居中、四状态身份一致 | 多轮编辑一致性 + 参考图能力权重最高 |

---

## 2. 服务商价格与免费额度总表

### 2.1 可用路线（支持参考图 / 图生图）

| 服务商 · 模型 | 单价（元/张） | 免费额度 | 限流 / 并发 | 商用与标识条款 | 适配评价 |
|---|---|---|---|---|---|
| **火山方舟 · Seedream 5.0 flash** `doubao-seedream-5-0-flash-260915` | **输入图免费** + 输出 **0.12** | 新用户**每模型各 200 张** | 官方能力表 500 IPM（部分文档写 50 张/分钟，须实测） | 即梦条款 3.5：生成内容知识产权由用户自行维护使用；3.3.4：界面须突出显示"由即梦AI提供技术支持"并链接 `jimeng.jianying.com`；保留 AI 标识，接入方自行做安全评估/算法备案 | **首选**：输入免费、最便宜、支持最多 10 张参考图、交互编辑、原生 RGBA（单张透明 PNG 图生图） |
| **火山方舟 · Seedream 5.5** `doubao-seedream-5-5-261028` | 输入 0.05 + 输出按像素：≤2.61M **0.13** / 2.61–4.63M **0.23** / 4.63–8.30M **0.52** | 同样 200 张 | **50 IPM**（2026-12-05 起全体统一） | 同上 | **效果升级档**：文生/图生均可原生 RGBA、最多 10 张参考、100 轮多轮编辑不跑偏；2K 方图编辑 = 0.05+0.23 = 0.28 元 |
| **火山方舟 · Seedream 4.0** `doubao-seedream-4-0-260415` | 输入图免费 + 输出 **0.20** | 200 张 | 500 IPM | 同上 | 组图/流式输出专用，5.5/5.0 不支持组图时才用 |
| **腾讯混元 · 图像风格化(图生图)** | **0.099**（月量 ≥1 万 0.094 / ≥10 万 0.088 / ≥100 万 0.066） | **50 次**（首次开通，1 年有效，各接口独立） | 默认 **3 并发**，叠加包 500 元/并发/天 | 用户有权自主处理生成图像，但须对输入输出负责；保留 AI 生成标识；模型算法备案号可查 | **最佳免费叠加 + 低价兜底**，且与 `legacy/cloudfunctions/customPetImageGenerator` 的历史实现同源 |
| **腾讯混元生图 3.0** | 0.20（资源包 200 元/1000 张） | 50 次（1 年） | **默认 1 并发**，扩容 500 元/并发/天 | 同上 | 并发过低，不推荐 C 端 |
| **阿里云百炼 · wan2.6-image** | **0.20**（输入 0.02 按模型口径另计） | **50 张**（开通 90 天） | RPM 300 / 异步队列 500 | 体验页产物不得商用，**必须走 API 调用**；保留 AI 标识 | 高并发兜底，免费额度可叠加 |
| **阿里云百炼 · qwen-image-3.0** | 输入 0.02 + 输出 **0.18**（1K/2K 同价）；pro 0.25/0.50 | 输入输出合计 **10 张**（90 天） | 10 并发 / RPM 20 / 队列 200 | 同上 | 画质强但 RPM 低，不适合 Worker 逐张高频 |
| **阿里云百炼 · Z-Image-Turbo** | $0.015 ≈ **0.11** | 100 张（90 天） | — | 同上；开源模型商用需看上游许可 | 低价备选，图生图能力需实测 |

> 火山方舟 5.0 pro（0.30 起，输入首张免费、第 2 张起 0.02）、5.5 pro 等更高档位在宠物精灵场景性价比不如 5.0 flash / 5.5，不列为主选。
> 腾讯与阿里在免费额度/资源包耗尽后**默认不会自动转后付费**：腾讯需手动开启后付费，阿里需确认按量付费开关；否则会直接报错。这是上线前必须核对的开关。

### 2.2 免费但**不适用**本场景（或仅开发期验证）

| 服务商 · 模型 | 价格 / 免费额度 | 为什么不建议做运行时主力 |
|---|---|---|
| 智谱 BigModel · CogView-3-Flash | **¥0/次，无次数上限**，实名即用 | 官方定位为**纯文生图**（输入模态仅文本），`/images/generations` 无参考图参数；并发按 V0–V3 权益等级，免费档通常 1 并发；免费模型商用条款需在模型页确认 |
| 硅基流动 · `Kwai-Kolors/Kolors` | **¥0/张长期免费**，实名 + 16 元代金券，实测 IPM=2 / IPD≈400 | 仅文生图（`model/prompt/image_size/negative_prompt` 四个字段，无参考图）；账户余额需 ≥0；输出可商用但受上游模型许可与 AI 标识约束 |
| ModelScope 魔搭 API-Inference | 免费（魔粒约 270/天，实测单模型 500 张/天） | 官方明示**非商业化、非盈利产品**，原则上**单并发**、"不适合高并发及 SLA 保障的线上任务" |
| Cloudflare Workers AI · FLUX.1-schnell | 每日 10,000 Neurons ≈ 57–230 张/天，免绑卡 | 海外服务，国内稳定性/合规不确定；输出归用户但模型本身有第三方许可（FLUX 系列商用条款需自查） |
| Pollinations.ai Classic | 免注册，单 IP 每 45 秒 1 张、≤768×768 | 吞吐过低、无 SLA、无 DPA；付费模型占比高，仅适合 demo |
| Google Gemini / Nano Banana | API **无免费层**，1K 输出 $0.0336（≈¥0.24） | 官方可用地区不含中国大陆，直连报 `User location is not supported` |

---

## 3. 对接架构：零改动后端契约 + 薄适配层

```text
小程序 ──> FastAPI API / Worker（现有代码不改）
                    │  POST $AI_PROVIDER_URL
                    │  Authorization: Bearer $AI_PROVIDER_TOKEN
                    │  Idempotency-Key: sha256(jobId|version|moods)
                    ▼
        ┌───────────────────────────────────────────┐
        │  image-adapter（独立 FastAPI 服务，ECS 同机） │
        │  1. 幂等表：key -> 4 状态 PNG 缓存           │
        │  2. Prompt 组装（traits + pose + 水彩模板）   │
        │  3. 身份锚点：idle 参考图缓存 + 状态派生      │
        │  4. 厂商路由：免费额度优先 -> 付费兜底         │
        │  5. RGBA/色键去背 + 768×768 + 质量校验        │
        │  6. URL 立即转存 + 审计日志（不含原图）        │
        └───────────┬──────────┬──────────┬───────────┘
                    ▼          ▼          ▼
          火山方舟 Seedream  腾讯混元   阿里云百炼
          (主：5.0 flash)   (图生图)   (wan2.6)
```

**为什么加适配层而不是后端直连厂商**：
1. `AI_PROVIDER_CONTRACT.md` 要求幂等去重和计费去重，任何一家厂商 API 都不识别后端生成的 `Idempotency-Key`；适配层用 PostgreSQL（或本地 SQLite）以该 key 为主键缓存结果，崩溃/重试直接命中，避免重复扣费。
2. 后端 `ai_provider.py` 输出校验很严（768×768 RGBA、四角透明、16 MiB 上限），厂商返回格式各异（URL / b64_json / 非方图），集中转换比改后端测试更稳。
3. 免费额度会耗尽、限流会触发，模型路由与降级收敛在一处，业务代码无感知。

**环境与部署**：
- 仅需在 ECS 的 `backend/.env` 把 `AI_PROVIDER_URL` 指向 `https://<adapter-host>/v1/custom-pet` 并配置 `AI_PROVIDER_TOKEN`；`AI_PROVIDER_TIMEOUT_SECONDS=60`、`WORKER_LEASE_SECONDS=360` 保持不变。
- 后端 `httpx.Client(trust_env=False)` 不走代理，ECS 直连国内厂商 API 正常；**本地开发调试适配层时需自行走 `http://127.0.0.1:8118`**（适配层可继承环境变量代理，与后端不同）。
- 若适配层与后端同机同域，注意 `AI_PROVIDER_URL` 校验要求绝对 HTTPS URL、无 query/fragment/credentials。

### 3.1 身份一致性与透明底策略

1. **idle 作为身份锚点**：Worker 第一个请求通常是 `idle`。适配层把生成结果（或原图 + 结构化 `traits`）按 `jobId + candidateVersion` 缓存为锚点参考图；随后 `feed/cuddle/hungry` 请求都以锚点 + 原图作为参考图输入，提示词只改姿态，保证四状态同一只宠物。
2. **透明底两级策略**：
   - 首选原生 RGBA：Seedream 5.0 flash 要求输入为带透明通道的 PNG 图生图；5.5 文生/图生均可直接 `background: "transparent"` + `output_format: "png"`（设为 jpeg 会报错）。
   - 兜底色键去背：其他厂商输出纯色背景时，复用 `image-gen-asset-workflow.md` 的 `#ff00ff` chroma-key 提示块 + `remove_chroma_key.py --auto-key border --soft-matte --despill`，再重采样至 768×768。
3. **质量闸门**（与 `validate_generated_png` 对齐）：RGBA 模式、768×768、四角 alpha=0、主体边界不触边且留安全边距、无文字/边框/水印、小尺寸下轮廓可辨。
4. **URL 立即转存**：Seedream 返回 URL 仅 **24 小时**有效，拿到后立刻下载并转成 base64 返回给后端；后端会自行落入私有 `DATA_DIR/storage/objects/users/...`。

### 3.2 降级链

```text
火山 5.0 flash（免费额度/¥0.12）
   ├─ 429 / 超时 / 质量失败 ─> 腾讯混元 图像风格化(图生图)（50 次免费/¥0.099）
   │                              └─ 并发满 ─> 阿里 wan2.6-image（50 张免费/¥0.20）
   └─ 效果不达标（身份漂移） ─> 火山 5.5（原生 RGBA + 多轮编辑，¥0.18–0.28）
```
路由状态（各账号免费剩余额度、是否开启后付费）存适配层本地表，按「免费额度未耗尽 → 单价最低 → 限流余量」排序；每家 429 后指数退避（1s/2s/4s）并切换下一家。

---

## 4. 适配层核心代码骨架（可直接粘贴）

以下为适配层主入口与火山方舟调用的最小可运行骨架，依赖 `fastapi`、`httpx`、`uvicorn`、`Pillow`；幂等表建议直接复用后端 PostgreSQL 的独立 schema/表。

```python
# app/main.py（image-adapter）
from __future__ import annotations

import base64
import hashlib
import io
import os
import time
from typing import Any

import httpx
from fastapi import FastAPI, Header, HTTPException
from PIL import Image

app = FastAPI()

ARK_BASE = "https://ark.cn-beijing.volces.com/api/v3"
ARK_KEY = os.environ["ARK_API_KEY"]
ADAPTER_TOKEN = os.environ["ADAPTER_TOKEN"]

# 建议落 PostgreSQL：CREATE TABLE provider_idempotency (key text PRIMARY KEY, images jsonb NOT NULL, created_at timestamptz DEFAULT now());
IDEMPOTENCY_CACHE: dict[str, dict[str, str]] = {}
ANCHORS: dict[str, bytes] = {}

STYLE = (
    "soft watercolor storybook illustration, kawaii children's game pet sprite, "
    "warm hand-painted texture, clean silhouette, no harsh vector outlines, "
    "single full-body centered pose, generous padding, no floor, no cast shadow, "
    "no text, no labels, no border, no frame, no watermark"
)
POSES = {
    "idle": "standing calmly, facing forward, friendly expression",
    "feed": "happily eating, looking down at a small bowl, joyful expression",
    "cuddle": "curled up / leaning for a cuddle, affectionate closed-eye smile",
    "hungry": "sitting eagerly with wide hopeful eyes, subtle begging pose",
}


def _to_b64_png(raw: bytes) -> str:
    img = Image.open(io.BytesIO(raw)).convert("RGBA")
    if img.size != (768, 768):
        img = img.resize((768, 768), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _call_seedream_flash(prompt: str, ref_png: bytes | None) -> bytes:
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    if ref_png is not None:
        content.append({
            "type": "image_url",
            "image_url": {"url": "data:image/png;base64," + base64.b64encode(ref_png).decode("ascii")},
        })
    payload = {
        "model": "doubao-seedream-5-0-flash-260915",
        "input": {"messages": [{"role": "user", "content": content}]},
        "parameters": {"size": "1024x1024", "response_format": "url", "watermark": False},
    }
    with httpx.Client(timeout=httpx.Timeout(50, connect=5)) as client:  # < 后端 60s
        r = client.post(f"{ARK_BASE}/images/generations", headers={"Authorization": f"Bearer {ARK_KEY}"}, json=payload)
        r.raise_for_status()
        data = r.json()["data"][0]
        url = data.get("url")
        if url:
            img = client.get(url)
            img.raise_for_status()
            return img.content
        return base64.b64decode(data["b64_json"])


@app.post("/v1/custom-pet")
def generate(body: dict[str, Any], authorization: str = Header(default=""), idempotency_key: str = Header(default="")):
    if authorization != f"Bearer {ADAPTER_TOKEN}" or not idempotency_key:
        raise HTTPException(status_code=401, detail="unauthorized")

    # 1) 幂等：命中直接返回，不重复调用厂商、不重复计费
    if idempotency_key in IDEMPOTENCY_CACHE:
        return {"images": IDEMPOTENCY_CACHE[idempotency_key]}

    moods: list[str] = body["moods"]
    traits = body.get("traits") or {}
    species = body.get("speciesLabel") or "pet"
    anchor_key = f"{body['jobId']}:{body['candidateVersion']}"
    source = base64.b64decode(body["sourceImageBase64"])
    ref = ANCHORS.get(anchor_key, source)

    result: dict[str, str] = {}
    for mood in moods:
        prompt = (
            f"{STYLE}. Subject: one {species} pet, identity features: {traits}. "
            f"Pose: {POSES[mood]}. Keep the exact same pet identity as the reference image."
        )
        raw = _call_seedream_flash(prompt, ref)
        result[mood] = _to_b64_png(raw)
        if mood == "idle":
            ANCHORS[anchor_key] = base64.b64decode(result[mood])

    IDEMPOTENCY_CACHE[idempotency_key] = result
    return {"images": result}
```

> 生产化前需补齐：持久化幂等表（带唯一索引与过期清理）、`b64_json` 优先以避免二次下载、腾讯混元/阿里 fallback、色键去背兜底、`user_id`（传后端 `jobId` 供厂商风控）、失败不写幂等缓存、生成内容 AI 元数据写入。

---

## 5. 成本测算

按 `docs/points-economy.md` 现行口径：每用户最多成功生成 **10 次**，每次 300 积分（约 3–10 天游玩积累，无现金收入）；每只成功宠物 **4 张图**，测试阶段整套重做次数暂不限。

| 阶段 / 方案 | 免费可覆盖 | 付费后单张 | 单只宠物（4 张） | 含 1 次整套重做（8 张） | 单用户 10 次（40 张，不含重做） |
|---|---|---|---|---|---|
| 火山 5.0 flash（主） | 200 张 = **50 只** | ¥0.12 | **¥0.48** | ¥0.96 | ¥4.80 |
| 火山 5.5（1K/1.5K 效果档） | 200 张 = **50 只** | ¥0.18 | ¥0.72 | ¥1.44 | ¥7.20 |
| 火山 5.5（2K 方图） | 同上 | ¥0.28 | ¥1.12 | ¥2.24 | ¥11.20 |
| 腾讯混元图像风格化 | 50 次 = **12 只** | ¥0.099 | **¥0.396** | ¥0.79 | ¥3.96 |
| 阿里 wan2.6-image | 50 张 = **12 只** | ¥0.20 | ¥0.80 | ¥1.60 | ¥8.00 |

**免费额度叠加**：火山 5.0 flash 200 + 火山 5.5 200 + 腾讯混元 50 + 阿里 Wan2.6 50 ≈ **500 张 = 约 125 只宠物**（按 4 张/只）；保守只算主链（5.0 flash 200 + 混元 50 + 阿里 50 = 300 张）也有 **75 只宠物**的零成本缓冲。

**成本风险与守护**（不改动 `points-economy.md` 的积分记账）：
1. 测试阶段"整套重做不限次"是最大敞口：一次重做 = 4 张 = ¥0.40–0.48，重度用户反复重做会线性放大成本。建议上线前给重做设次数上限（如 3 次/任务）或仅允许失败后重做。
2. 适配层记录 `jobId / openidHash / mood / 厂商 / 费用` 并按日汇总，设置日预算告警（如 ¥20/天）；超额自动降级或暂停生成并返回 503，不扣用户积分。
3. 厂商免费额度有 90 天～1 年有效期，按「先到期先用」消耗，避免过期作废。

---

## 6. 合规与授权清单

| 项 | 要求 |
|---|---|
| **AI 生成标识** | 按《人工智能生成合成内容标识办法》在宠物详情、结果预览和导出分享截图显示"AI 生成"显式标识；图片文件写入隐式元数据；**不得去除或关闭厂商隐式标识**（设计文档 §8） |
| **即梦/火山条款** | 专有条款 3.3.4：集成方须在界面**突出显示"由即梦AI提供技术支持"**并链接 `jimeng.jianying.com`；3.5：生成内容知识产权由用户自行在合法合规范围内维护使用；3.9：不得删除/篡改深度合成标识 |
| **算法备案与内容安全** | 面向公众提供生成式服务时，接入方需自行开展安全评估与算法备案，并建立输入/输出内容审核；火山/腾讯可作为底层已备案模型依赖（如腾讯混元算法备案号 `网信算备440305295988701230071号`） |
| **体验页禁商用** | 阿里云百炼模型广场体验页生成内容**不得商用/分发**，必须走 API；智谱免费模型商用权限需按模型页确认 |
| **隐私与数据** | 用户原图与结果仅本人可访问、不写入公开 `assets/`；删除宠物时联动清除；优先选付费层以免数据用于模型改进；日志不得记录原图二进制、签名 URL 或宠物名 |
| **开源模型许可** | 若后续切到自托管/托管开源模型（Kolors Apache 2.0、Qwen Research License、FLUX 系列），须逐模型核对商用许可，不能只看平台价格 |

---

## 7. 验收清单

| 编号 | 验收项 | 通过标准 |
|---|---|---|
| 验收 1 | 厂商账号与额度 | 火山方舟开通 5.0 flash + 5.5，确认各 200 张免费额度到账；腾讯混元确认 50 次免费；阿里百炼确认 Wan2.6 50 张；记录到期日 |
| 验收 2 | 契约兼容 | 适配层返回 `images` map 与请求 `moods` 完全一致，每张为合法 768×768 RGBA PNG，通过 `validate_generated_png` 与 `backend/tests/test_files.py` 同类校验 |
| 验收 3 | 幂等去重 | 用同一 `Idempotency-Key` 连续请求 2 次，厂商账单只增加 1 次，返回图片字节一致 |
| 验收 4 | 视觉与一致性 | 7 种模板 + 范围外物种各跑照片与插画输入；四状态物种/毛色/花纹/配饰一致，四角透明、无投影/文字/水印，小尺寸可辨 |
| 验收 5 | 降级与超时 | 模拟 429/超时/坏图，自动切到下一厂商并在 60s 内返回；全部失败时后端按 `failed` 退回 300 积分且不消耗生成次数 |
| 验收 6 | 合规与观测 | 界面出现"AI 生成"与即梦技术支持标识；适配层输出逐张成本与日汇总；生产不打印原图与长期 URL |

---

## 8. 核验来源

- 火山方舟模型价格：https://docs.volcengine.com/docs/ark/model-pricing
- 火山方舟图片生成教程（能力表、24h URL、限流）：https://console.volcengine.com/ark/region:cn-beijing/docs/image-generation-tutorial
- 火山引擎客户福利（每模型 200 张）：https://www.volcengine.com/docs/87301/2106521
- 即梦AI服务专用条款：https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-service-special-terms
- 腾讯混元生图计费概述：https://www.cloud.tencent.com/document/product/248/105925
- 腾讯混元生图常见问题（归属与备案）：https://cloud.tencent.com/document/faq/1729/106036
- 阿里云百炼 AI 生图免费额度：https://www.alibabacloud.com/zh/iat/ai-image-gen-b?_p_lc=1
- 阿里云百炼服务特别说明：https://help.aliyun.com/zh/model-studio/bailian-service-notes
- 阿里云 qwen-image-3.0 定价与限流：https://help.aliyun.com/en/model-studio/qwen-image-3-0
- 智谱 CogView-3-Flash / 图像生成 API：https://docs.bigmodel.cn/cn/guide/models/free/cogview-3-flash
- 硅基流动定价：https://www.siliconflow.cn/pricing
