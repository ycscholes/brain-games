import path from "path";
import fs from "fs";
import { defineConfig, type UserConfigExport } from "@tarojs/cli";
import TsconfigPathsPlugin from "tsconfig-paths-webpack-plugin";
import { UnifiedWebpackPluginV5 } from "weapp-tailwindcss/webpack";
import { resolveDevelopmentIdentity } from "../src/config/backend";
import devConfig from "./dev";
import prodConfig from "./prod";

function readEnvValue(filePath: string, key: string): string {
  if (!fs.existsSync(filePath)) {
    return "";
  }

  const line = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .find((item) => item.startsWith(`${key}=`));

  if (!line) {
    return "";
  }

  return line
    .slice(key.length + 1)
    .trim()
    .replace(/^["']|["']$/g, "");
}

function resolveEnvValue(key: string): string {
  if (process.env[key]) {
    return process.env[key] || "";
  }

  const mode = process.env.NODE_ENV === "development" ? "development" : "production";
  const envFileNames = [`.env.${mode}.local`, ".env.local", `.env.${mode}`];

  for (const envFileName of envFileNames) {
    const value = readEnvValue(path.resolve(__dirname, "..", envFileName), key);
    if (value) {
      return value;
    }
  }

  return "";
}

// https://taro-docs.jd.com/docs/next/config#defineconfig-辅助函数
export default defineConfig<"webpack5">(async (merge) => {
  const productionBuild = process.env.NODE_ENV !== "development";
  const webRelease = productionBuild && process.env.TARO_ENV === "h5";
  const tapTap = webRelease && process.env.BRAIN_CHANNEL === "taptap";
  const apiBaseUrl = webRelease ? "" : resolveEnvValue("TARO_API_BASE_URL");
  const assetBaseUrl = tapTap ? "." : resolveEnvValue("TARO_ASSET_BASE_URL");
  const devIdentity = resolveDevelopmentIdentity(
    resolveEnvValue("TARO_DEV_IDENTITY"),
    process.env.TARO_ENV,
    productionBuild,
  );
  const baseConfig: UserConfigExport<"webpack5"> = {
    projectName: "cici-brain-training",
    date: "2024-11-19",
    designWidth: 750,
    deviceRatio: {
      640: 2.34 / 2,
      750: 1,
      375: 2,
      828: 1.81 / 2,
    },
    sourceRoot: "src",
    outputRoot: tapTap ? "dist-taptap/game" : process.env.TARO_ENV === "h5" ? "dist-web/games" : "dist",
    plugins: ["@tarojs/plugin-html"],
    // // 配置全局 Scss 变量
    // sass: {
    //   data: `@use "@nutui/nutui-taro/dist/styles/variables.scss";`,
    // },
    defineConstants: {
      __TAPTAP__: JSON.stringify(tapTap),
      __CUSTOM_PET_GENERATION_ENABLED__: "false",
      __TARO_API_BASE_URL__: JSON.stringify(apiBaseUrl),
      __PET_FALLBACK_URL__: JSON.stringify(
        process.env.TARO_ENV === "weapp" ? resolveEnvValue("TARO_PET_FALLBACK_URL") : "",
      ),
      __TARO_ASSET_BASE_URL__: JSON.stringify(assetBaseUrl),
      __TARO_DEV_IDENTITY__: JSON.stringify(devIdentity),
      __TARO_PRODUCTION_BUILD__: JSON.stringify(productionBuild),
    },
    env: {
      TARO_API_BASE_URL: JSON.stringify(apiBaseUrl),
      TARO_ASSET_BASE_URL: JSON.stringify(assetBaseUrl),
      TARO_DEV_IDENTITY: JSON.stringify(devIdentity),
    },
    copy: {
      patterns: [],
      options: {},
    },
    framework: "react",
    compiler: "webpack5",
    cache: {
      enable: false, // Webpack 持久化缓存配置，建议开启。默认配置请参考：https://docs.taro.zone/docs/config-detail#cache
    },
    mini: {
      compiler: {
        type: "webpack5",
        prebundle: {
          enable: false,
        },
      },
      postcss: {
        pxtransform: {
          enable: true,
          config: {},
        },
        cssModules: {
          enable: false, // 默认为 false，如需使用 css modules 功能，则设为 true
          config: {
            namingPattern: "module", // 转换模式，取值为 global/module
            generateScopedName: "[name]__[local]___[hash:base64:5]",
          },
        },
      },
      optimizeMainPackage: {
        enable: true,
      },
      webpackChain(chain) {
        chain.merge({
          plugin: {
            install: {
              plugin: UnifiedWebpackPluginV5,
              args: [
                {
                  appType: "taro",
                  // 下面个配置，会开启 rem -> rpx 的转化
                  rem2rpx: true,
                  cssEntries: [path.resolve(__dirname, "..", "src/app.scss")],
                },
              ],
            },
          },
        });
      },
    },
    h5: {
      publicPath: tapTap ? "./" : "/games/",
      router: { mode: "hash" },
      staticDirectory: "static",
      output: {
        filename: "js/[name].[hash:8].js",
        chunkFilename: "js/[name].[chunkhash:8].js",
      },
      miniCssExtractPluginOption: {
        ignoreOrder: true,
        filename: "css/[name].[hash].css",
        chunkFilename: "css/[name].[chunkhash].css",
      },
      postcss: {
        autoprefixer: {
          enable: true,
          config: {},
        },
        cssModules: {
          enable: false, // 默认为 false，如需使用 css modules 功能，则设为 true
          config: {
            namingPattern: "module", // 转换模式，取值为 global/module
            generateScopedName: "[name]__[local]___[hash:base64:5]",
          },
        },
      },
      webpackChain(chain) {
        chain.resolve.plugin("tsconfig-paths").use(TsconfigPathsPlugin);
      },
    },
    rn: {
      appName: "taroDemo",
      postcss: {
        cssModules: {
          enable: false, // 默认为 false，如需使用 css modules 功能，则设为 true
        },
      },
    },
  };
  if (process.env.NODE_ENV === "development") {
    // 本地开发构建配置（不混淆压缩）
    return merge({}, baseConfig, devConfig);
  }
  // 生产构建配置（默认开启压缩混淆等）
  return merge({}, baseConfig, prodConfig);
});
