import Taro from "@tarojs/taro";
import { API_CONFIG } from "../../../config/backend";
import type { LoginResult, UserSnapshotResult } from "../types";

const REQUEST_TIMEOUT_MS = 15_000;
const SESSION_STORAGE_KEY_PREFIX = "backend_auth_session_v1";
const SESSION_EXPIRY_BUFFER_MS = 5_000;

interface BackendAuthSession {
  openid: string;
  accessToken: string;
  expiresAt: number;
}

interface BackendAuthContext {
  apiBaseUrl: string;
  devIdentity: string;
  namespace: string;
}

interface HttpResponse<T> {
  statusCode: number;
  data: T;
}

type HttpMethod = "GET" | "POST" | "DELETE";

const loginPromises = new Map<string, Promise<BackendAuthSession>>();

function getSessionNamespace(apiBaseUrl: string, devIdentity: string): string {
  return `${encodeURIComponent(apiBaseUrl)}:${encodeURIComponent(devIdentity || "wechat")}`;
}

function getSessionStorageKey(context: BackendAuthContext): string {
  return `${SESSION_STORAGE_KEY_PREFIX}:${context.namespace}`;
}

function requireApiBaseUrl(): string {
  if (!API_CONFIG.apiBaseUrl) {
    throw new Error("后端 API 地址未配置");
  }
  return API_CONFIG.apiBaseUrl;
}

function createAuthContext(): BackendAuthContext {
  const apiBaseUrl = requireApiBaseUrl();
  const devIdentity = API_CONFIG.devIdentity;
  return {
    apiBaseUrl,
    devIdentity,
    namespace: getSessionNamespace(apiBaseUrl, devIdentity),
  };
}

function readStoredSession(context: BackendAuthContext): BackendAuthSession | null {
  try {
    const raw = Taro.getStorageSync(getSessionStorageKey(context));
    const session =
      typeof raw === "string" ? (JSON.parse(raw) as Partial<BackendAuthSession>) : null;
    if (
      session &&
      typeof session.openid === "string" &&
      typeof session.accessToken === "string" &&
      session.openid.trim().length > 0 &&
      session.accessToken.trim().length > 0 &&
      typeof session.expiresAt === "number" &&
      Number.isFinite(session.expiresAt) &&
      session.expiresAt > Date.now() + SESSION_EXPIRY_BUFFER_MS
    ) {
      return session as BackendAuthSession;
    }
  } catch {
    // Invalid local credentials are ignored and replaced with a fresh login.
  }
  return null;
}

function writeStoredSession(session: BackendAuthSession, context: BackendAuthContext): void {
  try {
    Taro.setStorageSync(getSessionStorageKey(context), JSON.stringify(session));
  } catch {
    // A storage failure should not turn a successful login into a failed request.
  }
}

function clearStoredSession(context: BackendAuthContext): void {
  try {
    Taro.removeStorageSync(getSessionStorageKey(context));
  } catch {
    try {
      Taro.setStorageSync(getSessionStorageKey(context), "");
    } catch {
      // Authentication can still retry if the runtime storage service is unavailable.
    }
  }
}

function getErrorMessage(data: unknown, statusCode: number): string {
  if (data && typeof data === "object") {
    const payload = data as { detail?: unknown; error?: unknown; message?: unknown };
    for (const value of [payload.detail, payload.error, payload.message]) {
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }
  }
  return `后端请求失败（HTTP ${statusCode}）`;
}

function assertSuccess<T>(response: HttpResponse<T>): T {
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(getErrorMessage(response.data, response.statusCode));
  }
  return response.data;
}

async function requestUnauthenticated<T>(
  path: string,
  method: HttpMethod,
  context: BackendAuthContext,
  data?: unknown,
): Promise<T> {
  const response = await Taro.request<T>({
    url: `${context.apiBaseUrl}${path}`,
    method,
    data,
    timeout: REQUEST_TIMEOUT_MS,
    dataType: "json",
    header: { "content-type": "application/json" },
  });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Object.assign(new Error(getErrorMessage(response.data, response.statusCode)), {
      statusCode: response.statusCode,
    });
  }
  return response.data;
}

async function performLogin(context: BackendAuthContext): Promise<BackendAuthSession> {
  const existingLogin = loginPromises.get(context.namespace);
  if (existingLogin) {
    return existingLogin;
  }

  const loginPromise = (async () => {
    const credentials = context.devIdentity
      ? { devIdentity: context.devIdentity }
      : await Taro.login({ timeout: REQUEST_TIMEOUT_MS }).then(({ code }) => {
          if (!code) {
            throw new Error("微信登录未返回 code");
          }
          return { code };
        });
    const session = await exchangeCredentials(context, credentials);
    writeStoredSession(session, context);
    return session;
  })();
  loginPromises.set(context.namespace, loginPromise);

  try {
    return await loginPromise;
  } finally {
    if (loginPromises.get(context.namespace) === loginPromise) {
      loginPromises.delete(context.namespace);
    }
  }
}

async function exchangeCredentials(
  context: BackendAuthContext,
  credentials: { code: string } | { devIdentity: string },
) {
  const response = await requestUnauthenticated<{
    openid?: unknown;
    accessToken?: unknown;
    expiresIn?: unknown;
  }>("/api/auth/login", "POST", context, credentials);

  if (
    typeof response?.openid !== "string" ||
    !response.openid.trim() ||
    typeof response.accessToken !== "string" ||
    !response.accessToken.trim() ||
    typeof response.expiresIn !== "number" ||
    !Number.isFinite(response.expiresIn) ||
    response.expiresIn <= 0 ||
    !Number.isFinite(Date.now() + response.expiresIn * 1000)
  ) {
    throw new Error("后端登录响应无效");
  }

  const session = {
    openid: response.openid,
    accessToken: response.accessToken,
    expiresAt: Date.now() + response.expiresIn * 1000,
  };
  return session;
}

export async function checkBackendLogin(code: string, expectedOwner: string | null) {
  const context = createAuthContext();
  const session = await exchangeCredentials(context, { code });
  if (expectedOwner && expectedOwner !== session.openid) throw new Error("owner mismatch");
  writeStoredSession(session, context);
  if (readStoredSession(context)?.accessToken !== session.accessToken)
    throw new Error("session storage");
  return session.openid;
}

async function getSession(
  forceRefresh = false,
  context = createAuthContext(),
): Promise<BackendAuthSession> {
  if (!forceRefresh) {
    const cached = readStoredSession(context);
    if (cached) {
      return cached;
    }
  }
  clearStoredSession(context);
  return performLogin(context);
}

async function requestWithToken<T>(
  path: string,
  method: HttpMethod,
  data: unknown,
  token: string,
  context: BackendAuthContext,
): Promise<HttpResponse<T>> {
  return Taro.request<T>({
    url: `${context.apiBaseUrl}${path}`,
    method,
    data,
    timeout: REQUEST_TIMEOUT_MS,
    dataType: "json",
    header: {
      "content-type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function requestBackendJson<T>(
  path: string,
  method: HttpMethod,
  data?: unknown,
): Promise<T> {
  const context = createAuthContext();
  const session = await getSession(false, context);
  const firstResponse = await requestWithToken<T>(path, method, data, session.accessToken, context);
  if (firstResponse.statusCode !== 401) {
    return assertSuccess(firstResponse);
  }

  clearStoredSession(context);
  const refreshed = await getSession(true, context);
  const retryResponse = await requestWithToken<T>(
    path,
    method,
    data,
    refreshed.accessToken,
    context,
  );
  return assertSuccess(retryResponse);
}

function parseUploadData<T>(data: unknown): T {
  if (typeof data !== "string") {
    return data as T;
  }
  try {
    return JSON.parse(data) as T;
  } catch {
    throw new Error("后端上传响应格式无效");
  }
}

async function uploadWithToken<T>(
  filePath: string,
  jobId: string,
  token: string,
  context: BackendAuthContext,
): Promise<HttpResponse<T>> {
  const response = await Taro.uploadFile({
    url: `${context.apiBaseUrl}/api/files/upload`,
    filePath,
    name: "file",
    formData: { jobId },
    header: { Authorization: `Bearer ${token}` },
    timeout: REQUEST_TIMEOUT_MS,
  });
  return {
    statusCode: response.statusCode,
    data: parseUploadData<T>(response.data),
  };
}

export async function uploadBackendFile(
  filePath: string,
  jobId: string,
): Promise<{ fileID: string }> {
  const context = createAuthContext();
  const session = await getSession(false, context);
  const firstResponse = await uploadWithToken<{ fileID?: unknown }>(
    filePath,
    jobId,
    session.accessToken,
    context,
  );
  const response =
    firstResponse.statusCode === 401
      ? await uploadWithToken<{ fileID?: unknown }>(
          filePath,
          jobId,
          (await getSession(true, context)).accessToken,
          context,
        )
      : firstResponse;
  const result = assertSuccess(response);

  if (typeof result?.fileID !== "string" || !result.fileID) {
    throw new Error("后端上传响应缺少 fileID");
  }
  return { fileID: result.fileID };
}

export async function callLoginFunction(): Promise<LoginResult | null> {
  const session = await getSession(false, createAuthContext());
  return { openid: session.openid };
}

export async function callGetUserDataFunction(): Promise<UserSnapshotResult> {
  return requestBackendJson<UserSnapshotResult>("/api/user-data", "GET");
}

export async function callSyncUserDataFunction(data: Record<string, unknown>) {
  const result = await requestBackendJson<{ updatedAt?: string }>("/api/user-data", "POST", data);
  return { result };
}

// Analytics must never trigger login or retry under a different account.
export async function sendPlayBatch(owner: string, rows: object[]): Promise<boolean> {
  if (process.env.TARO_ENV !== "weapp" || !API_CONFIG.apiBaseUrl) return false;
  const context = createAuthContext();
  const session = readStoredSession(context);
  if (!session || session.openid !== owner) return false;
  const response = await requestWithToken<{ accepted?: number }>(
    "/api/play-observations",
    "POST",
    rows,
    session.accessToken,
    context,
  );
  return response.statusCode === 200 && response.data?.accepted === rows.length;
}
