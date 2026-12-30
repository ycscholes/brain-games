export interface BackendConfig {
  apiBaseUrl: string;
  assetBaseUrl: string;
  devIdentity: string;
  productionBuild: boolean;
}

type BackendEnvironment = Record<string, string | undefined>;

export function resolveDevelopmentIdentity(
  identity: string | undefined,
  targetEnvironment: string | undefined,
  productionBuild: boolean,
): string {
  return productionBuild || targetEnvironment !== "h5" ? "" : (identity || "").trim();
}

function normalizeBaseUrl(value: string | undefined): string {
  return (value || "").trim().replace(/\/+$/, "");
}

export function resolveBackendConfig(
  environment: BackendEnvironment,
  productionBuild: boolean,
): BackendConfig {
  return {
    apiBaseUrl: normalizeBaseUrl(environment.TARO_API_BASE_URL),
    assetBaseUrl: normalizeBaseUrl(environment.TARO_ASSET_BASE_URL),
    devIdentity: productionBuild ? "" : (environment.TARO_DEV_IDENTITY || "").trim(),
    productionBuild,
  };
}

const productionBuild =
  typeof __TARO_PRODUCTION_BUILD__ !== "undefined"
    ? __TARO_PRODUCTION_BUILD__
    : process.env.NODE_ENV === "production";

export const API_CONFIG = resolveBackendConfig(
  {
    TARO_API_BASE_URL:
      typeof __TARO_API_BASE_URL__ !== "undefined"
        ? __TARO_API_BASE_URL__
        : process.env.TARO_API_BASE_URL,
    TARO_ASSET_BASE_URL:
      typeof __TARO_ASSET_BASE_URL__ !== "undefined"
        ? __TARO_ASSET_BASE_URL__
        : process.env.TARO_ASSET_BASE_URL,
    TARO_DEV_IDENTITY:
      typeof __TARO_DEV_IDENTITY__ !== "undefined"
        ? __TARO_DEV_IDENTITY__
        : process.env.TARO_DEV_IDENTITY,
  },
  productionBuild,
);

export function getAssetUrl(path: string): string {
  if (process.env.TARO_ENV === "h5" && API_CONFIG.productionBuild) {
    const base = API_CONFIG.assetBaseUrl === "." ? document.baseURI : window.location.origin + "/";
    return new URL("./" + path.replace(/^\/+/, ""), base).href;
  }
  if (!API_CONFIG.assetBaseUrl) {
    return "";
  }

  return `${API_CONFIG.assetBaseUrl}/${path.replace(/^\/+/, "")}`;
}
