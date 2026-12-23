# 阿里云 ECS 静态资源发布

生产服务器使用 Nginx 从 `/var/www/bg-static/assets/` 提供公开资源。小程序读取 `TARO_ASSET_BASE_URL`，H5 生产环境使用同源路径。用户照片、私有素材、凭据和数据库备份不得放入此目录。

## 版本与路径

版本字段位于 `miniprogram/config/remote-assets.json`。修改已发布文件前先递增对应版本，并发布该版本所需的全部同组文件。保留旧版本，避免破坏已安装客户端。源目录相对 `asset-backups/`。

| 源文件 | 服务器相对路径 | 版本字段 |
| --- | --- | --- |
| `aliyun-images/pets/` 中的精灵和食物 | `<版本>/pets/` | `petAssetVersion` |
| `aliyun-images/games/traffic-escape/*.png` | `games/traffic-escape/<版本>/` | `trafficVehicleAssetVersion` |
| `aliyun-images/games/bird-count/<版本>/runners.png` | `games/bird-count/<版本>/` | `farmRunnerAssetVersion` |
| `aliyun-audio/<版本>/*.m4a` | `audio/<版本>/` | `audioAssetVersion` |

## 检查、上传与验收

在 `miniprogram/` 下执行。检查和预览无需凭据，也不会连接 ECS。

```sh
npm run assets:check
npm run audio:check
npm run assets:upload -- --dry-run
npm run audio:upload -- --dry-run
```

远程操作使用已登录的阿里云 Workbench CLI。在当前终端设置 `ALIYUN_REGION` 和 `ALIYUN_ECS_INSTANCE_ID` 指向目标 ECS。不要把凭据写进仓库或小程序的环境文件。仅在明确需要发布时运行上传命令。

```sh
# 只读对比本地和 ECS 上的 SHA-256
npm run assets:verify
npm run audio:verify

# 发布单个文件
npm run assets:upload -- games/traffic-escape/overhead.png
npm run audio:upload -- tap.m4a
```

不传文件名时，脚本按类型检查清单中的全部公开文件，跳过内容一致的文件，只补齐缺失文件。同路径内容冲突会终止发布。脚本拒绝任意路径、符号链接和非公开文件。参考拼图、预览图、应用图标和 WAV 源文件不在发布清单中。

最后从 HTTPS 地址下载并比对内容。在微信开发者工具检查实际显示的图集尺寸，避免把首屏压缩图误判为远程加载成功。ECS 文件校验不覆盖域名、TLS、微信合法域名和真机网络。
