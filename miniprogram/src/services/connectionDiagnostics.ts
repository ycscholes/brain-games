import Taro from "@tarojs/taro";
import { API_CONFIG } from "../config/backend";
import { checkBackendLogin } from "./user-data/cloud/backendHttpClient";
import { readCloudSyncMeta } from "./user-data/local/cloudSyncMetaStore";
import { initializeCloudSync } from "./user-data/sync/userDataSyncService";
import { flushObservations, observationStatus } from "./playObservations";

export const checks = {
  health: "HTTPS 健康检查",
  wechat: "微信登录凭证",
  login: "后端登录",
  read: "用户数据读取",
  write: "备份写入",
  stats: "对局统计上报",
};
type Key = keyof typeof checks;
export type Results = Partial<Record<Key, string>>;
export const target = API_CONFIG.apiBaseUrl;
export function diagnoseError(e: unknown) {
  const err = e as { errMsg?: string; message?: string; statusCode?: number };
  const msg = String(err?.errMsg || err?.message || "");
  if (/url not in domain list|domain not configured|不在.*合法域名/i.test(msg))
    return "微信 request 合法域名未通过";
  if (/ssl|tls|certificate/i.test(msg)) return "TLS 连接失败";
  if (/timeout|timed out/i.test(msg)) return "请求超时";
  if (/41002|appid missing/i.test(msg)) return "缺少 AppID";
  if (/owner mismatch/.test(msg)) return "账号变化，已停止同步";
  if (/session storage/.test(msg)) return "登录会话未保存";
  if (/reset|connection refused/i.test(msg)) return "连接被重置或拒绝";
  if (typeof err?.statusCode === "number") return "HTTP " + err.statusCode;
  const code = msg.match(/(?:errcode|errno|错误码)[：:= ]+(-?\d{1,7})/i);
  return code ? "错误码 " + code[1] : "请求失败";
}

export async function runDiagnostics(update: (r: Results) => void) {
  const rows: Results = {};
  function show(k: Key, state: string) {
    rows[k] = state;
    update({ ...rows });
  }
  async function check<T>(k: Key, fn: () => Promise<T>) {
    show(k, "检测中…");
    try {
      const result = await fn();
      show(k, "成功");
      return result;
    } catch (e) {
      show(k, diagnoseError(e));
      return undefined;
    }
  }
  try {
    const [, code] = await Promise.all([
      check("health", async () => {
        const res = await Taro.request<{ status: string }>({
          url: target + "/healthz",
          timeout: 10000,
        });
        if (res.statusCode !== 200) throw { statusCode: res.statusCode };
        if (res.data?.status !== "ok") throw new Error("invalid health");
      }),
      check("wechat", async () => {
        const login = await Taro.login({ timeout: 10000 });
        if (!login.code) throw new Error("no code");
        return login.code;
      }),
    ]);
    if (!code) return;
    const owner = await check("login", () => checkBackendLogin(code, readCloudSyncMeta().openid));
    if (!owner) return;
    if (readCloudSyncMeta().openid && readCloudSyncMeta().openid !== owner) {
      show("read", "账号变化，已停止同步");
      return;
    }
    await initializeCloudSync((key, state) =>
      show(key, state === "ok" ? "成功" : state === "skipped" ? "无需写入" : "检测中…"),
    );
    const meta = readCloudSyncMeta();
    if (meta.lastSyncStatus === "error") {
      show(rows.read === "成功" ? "write" : "read", meta.lastSyncError || "失败");
    }
    if (!meta.cloudEnabled || meta.openid !== owner) return;
    const before = observationStatus().pending;
    if (!before) {
      show("stats", "没有待传对局");
      return;
    }
    show("stats", "检测中…");
    await flushObservations();
    const left = observationStatus().pending;
    show("stats", left ? "仍待传 " + left + " 局" : "成功 · " + before + " 局");
  } finally {
    for (const k of Object.keys(checks) as Key[]) {
      if (!rows[k]) show(k, "跳过 · 前置条件未满足");
      else if (rows[k] === "检测中…") show(k, "未确认");
    }
  }
}
