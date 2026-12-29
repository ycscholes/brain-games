# 阿里云 ECS 音频备份

小程序按需从 `/assets/audio/v2/` 读取 AAC/M4A，不把音乐打进包内。旧客户端仍可读取 `v1/`，旧曲来源见[第三方音频台账](../../docs/third-party-audio.md)。

| 文件 | 场景 | 时长 | 综合响度 |
| --- | --- | --- | --- |
| `home.m4a`《纸上花园》 | 首页 | 59.95 秒 | −20.0 LUFS |
| `focus.m4a`《铅笔轻落》 | 单项训练准备页 | 47.96 秒 | −22.0 LUFS |
| `gauntlet.m4a`《纸鸢出发》 | 大闯关准备页 | 44.99 秒 | −20.5 LUFS |

三首纯音乐由 OpenAI Sound 为项目生成，分别剪辑循环接缝并调整增益，再用 macOS `afconvert -f m4af -d aac -b 96000` 编码。响度由解码后的音频测得。小程序使用独立音乐开关和 0.18 播放音量。自动进入闯关关卡、答题和结算时不播背景音乐，H5 沿用不自动播放的设置。

`tap.m4a`、`correct.m4a`、`wrong.m4a`、`complete.m4a` 沿用 v1 的提示音。原始 WAV 在 `v1/source-wav/`，可从仓库根目录运行 `node scripts/generate-audio-cues.mjs` 在当前版本的 `source-wav/` 下重新生成。

在 `miniprogram/` 下运行 `npm run audio:check` 和 `npm run audio:upload -- --dry-run`。发布与校验步骤见[阿里云 ECS 静态资源发布](../aliyun-images/README.md)。
