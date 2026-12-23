# 阿里云静态图片发布

`cloudbase-images` 是历史目录名。小程序通过 `TARO_ASSET_BASE_URL` 请求阿里云 ECS 上的静态资源。旧的 `npm run assets:upload` 仅适用于历史 CloudBase 环境。

1. 在 `miniprogram/config/remote-assets.json` 中为变更的图集递增版本。在 `miniprogram/` 执行 `npm run assets:check`。
2. 使用阿里云 Workbench 上传文件，经校验后安装到 ECS 的 `/var/www/bg-static/assets/` 下。保留原版本，避免旧客户端和缓存失效。
3. 按下表映射目录，文件名保持不变。版本取自上述配置文件。

| 仓库源目录 | ECS 相对目录 |
| --- | --- |
| `games/traffic-escape/` | `games/traffic-escape/<trafficVehicleAssetVersion>/` |
| `games/bird-count/<farmRunnerAssetVersion>/` | `games/bird-count/<farmRunnerAssetVersion>/` |
| `pets/` | `<petAssetVersion>/pets/` |

发布后通过 HTTPS 下载 `/assets/` 下的对应文件，与仓库源文件逐个比对。微信开发者工具中检查游戏元素的实际背景图片尺寸，确认已经从首屏压缩图切换到高清图集。
