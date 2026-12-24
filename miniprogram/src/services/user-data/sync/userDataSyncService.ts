import { API_CONFIG } from "../../../config/backend";
import { userDataCloudRepository } from "../cloud/userDataCloudRepository";
import { registerUserDataChangeHandler } from "../local/changeNotifier";
import { userDataLocalRepository } from "../local/userDataLocalRepository";
import { emitCloudSyncStatusChangedEvent, emitUserDataChangedEvent } from "../local/userDataEvents";
import type { CloudSyncMeta } from "../types";

const CLOUD_SYNC_DEBOUNCE_MS = 1500;

let pendingSyncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = false;
let syncQueuedWhileInFlight = false;
let initializePromise: Promise<void> | null = null;
let activeSyncPromise: Promise<void> | null = null;

function syncErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : String((error as { errMsg?: string } | null)?.errMsg || "");
  if (/url not in domain list/i.test(message)) return "微信未允许此服务器域名";
  if (/ssl|tls|certificate/i.test(message)) return "无法建立安全连接";
  if (/timeout/i.test(message)) return "连接服务器超时";
  return error instanceof Error ? error.message : "连接服务器失败，请稍后重试";
}

export function getCloudSyncStatusText(meta: CloudSyncMeta): string {
  if (meta.lastSyncError === "missing backend api url") return "后端备份未启用：缺少后端 API 地址";
  if (meta.lastSyncStatus === "syncing") return "后端备份同步中";
  if (meta.lastSyncStatus === "error")
    return meta.lastSyncError ? `后端备份失败：${meta.lastSyncError}` : "后端备份失败";
  if (!meta.cloudEnabled) return "后端备份未启用";
  if (meta.lastCloudSyncAt) return `最近后端备份：${meta.lastCloudSyncAt}`;
  return "后端备份已启用";
}

async function uploadSnapshot(reason: "startup" | "change") {
  if (syncInFlight) {
    if (reason === "change") {
      syncQueuedWhileInFlight = true;
    }
    return activeSyncPromise || undefined;
  }

  activeSyncPromise = uploadSnapshotOnce(reason);
  await activeSyncPromise;
}

async function uploadSnapshotOnce(reason: "startup" | "change") {
  const meta = userDataLocalRepository.readCloudSyncMeta();
  if (!meta.openid) {
    return;
  }

  syncInFlight = true;
  userDataLocalRepository.saveCloudSyncMeta({
    cloudEnabled: true,
    lastCloudSyncAttemptAt: new Date().toISOString(),
    lastSyncStatus: "syncing",
    lastSyncError: null,
  });
  emitCloudSyncStatusChangedEvent();

  try {
    const snapshot = userDataLocalRepository.buildSnapshot(meta.openid);
    const snapshotHash = userDataLocalRepository.createSnapshotHashFromCloudSnapshot(snapshot);

    if (reason === "change" && snapshotHash === meta.lastSyncedSnapshotHash) {
      userDataLocalRepository.saveCloudSyncMeta({
        lastSyncStatus: "success",
      });
      emitCloudSyncStatusChangedEvent();
      return;
    }

    const updatedAt = await userDataCloudRepository.pushSnapshot(snapshot);
    userDataLocalRepository.saveCloudSyncMeta({
      cloudEnabled: true,
      lastCloudSyncAt: updatedAt,
      lastSyncedSnapshotHash: snapshotHash,
      lastSyncStatus: "success",
      lastSyncError: null,
    });
    emitCloudSyncStatusChangedEvent();
  } catch (error) {
    const message = syncErrorMessage(error);
    userDataLocalRepository.saveCloudSyncMeta({
      lastSyncStatus: "error",
      lastSyncError: message,
    });
    emitCloudSyncStatusChangedEvent();
  } finally {
    syncInFlight = false;
    activeSyncPromise = null;
    if (syncQueuedWhileInFlight) {
      syncQueuedWhileInFlight = false;
      scheduleCloudBackup();
    }
  }
}

function scheduleCloudBackup() {
  if (pendingSyncTimer) {
    clearTimeout(pendingSyncTimer);
  }

  pendingSyncTimer = setTimeout(() => {
    pendingSyncTimer = null;
    void uploadSnapshot("change");
  }, CLOUD_SYNC_DEBOUNCE_MS);
}

type SyncStep = (step: "read" | "write", state: "running" | "ok" | "skipped") => void;
async function bootstrapCloudSync(report?: SyncStep) {
  try {
    const openid = await userDataCloudRepository.ensureIdentity();
    if (!openid) {
      userDataLocalRepository.saveCloudSyncMeta({
        cloudEnabled: false,
      });
      emitCloudSyncStatusChangedEvent();
      return;
    }

    report?.("read", "running");
    const cloudSnapshot = await userDataCloudRepository.pullSnapshot();
    report?.("read", "ok");
    report?.("write", "skipped");
    // A game may finish while the network request is in flight.
    const localHasData = userDataLocalRepository.hasMeaningfulLocalData();
    const meta = userDataLocalRepository.readCloudSyncMeta();

    if (cloudSnapshot && !localHasData) {
      userDataLocalRepository.applySnapshot(cloudSnapshot);
      userDataLocalRepository.saveCloudSyncMeta({
        cloudEnabled: true,
        restoreAttempted: true,
        lastCloudSyncAt: cloudSnapshot.updatedAt,
        lastSyncedSnapshotHash:
          userDataLocalRepository.createSnapshotHashFromCloudSnapshot(cloudSnapshot),
        lastSyncStatus: "success",
        lastSyncError: null,
      });
      emitCloudSyncStatusChangedEvent();
      emitUserDataChangedEvent();
      return;
    }

    if (localHasData && userDataLocalRepository.isLocalSnapshotNewer(meta, cloudSnapshot)) {
      report?.("write", "running");
      await uploadSnapshot("startup");
      if (userDataLocalRepository.readCloudSyncMeta().lastSyncStatus === "success")
        report?.("write", "ok");
      return;
    }

    if (cloudSnapshot) {
      userDataLocalRepository.applySnapshot(cloudSnapshot);
      userDataLocalRepository.saveCloudSyncMeta({
        cloudEnabled: true,
        restoreAttempted: true,
        lastCloudSyncAt: cloudSnapshot.updatedAt,
        lastSyncedSnapshotHash:
          userDataLocalRepository.createSnapshotHashFromCloudSnapshot(cloudSnapshot),
        lastSyncStatus: "success",
        lastSyncError: null,
      });
      emitCloudSyncStatusChangedEvent();
      emitUserDataChangedEvent();
      return;
    }

    userDataLocalRepository.saveCloudSyncMeta({
      cloudEnabled: true,
      lastSyncStatus: "success",
    });
    emitCloudSyncStatusChangedEvent();
  } catch (error) {
    const message = syncErrorMessage(error);
    userDataLocalRepository.saveCloudSyncMeta({
      cloudEnabled: false,
      lastSyncStatus: "error",
      lastSyncError: message,
    });
    emitCloudSyncStatusChangedEvent();
  }
}

export async function initializeCloudSync(report?: SyncStep) {
  if (initializePromise) {
    if (!report) return initializePromise;
    await initializePromise;
  }

  initializePromise = initializeCloudSyncOnce(report).finally(() => {
    initializePromise = null;
  });
  return initializePromise;
}

async function initializeCloudSyncOnce(report?: SyncStep) {
  if (!API_CONFIG.apiBaseUrl) {
    userDataLocalRepository.saveCloudSyncMeta({
      cloudEnabled: false,
      lastSyncStatus: "idle",
      lastSyncError: "missing backend api url",
    });
    emitCloudSyncStatusChangedEvent();
    return;
  }

  registerUserDataChangeHandler(() => {
    scheduleCloudBackup();
  });

  if (pendingSyncTimer) {
    clearTimeout(pendingSyncTimer);
    pendingSyncTimer = null;
  }
  if (activeSyncPromise) await activeSyncPromise;
  await bootstrapCloudSync(report);
}

export async function syncLocalUserDataToCloudNow() {
  if (!API_CONFIG.apiBaseUrl) {
    return;
  }

  if (pendingSyncTimer) {
    clearTimeout(pendingSyncTimer);
    pendingSyncTimer = null;
  }

  if (syncInFlight && activeSyncPromise) {
    await activeSyncPromise;
  }

  let meta = userDataLocalRepository.readCloudSyncMeta();
  let openid = meta.openid;
  if (!openid) {
    openid = await userDataCloudRepository.ensureIdentity();
  }
  if (!openid) {
    return;
  }

  meta = userDataLocalRepository.readCloudSyncMeta();
  const snapshot = userDataLocalRepository.buildSnapshot(openid);
  const snapshotHash = userDataLocalRepository.createSnapshotHashFromCloudSnapshot(snapshot);
  if (snapshotHash === meta.lastSyncedSnapshotHash) {
    return;
  }

  userDataLocalRepository.saveCloudSyncMeta({
    cloudEnabled: true,
    lastCloudSyncAttemptAt: new Date().toISOString(),
    lastSyncStatus: "syncing",
    lastSyncError: null,
  });
  emitCloudSyncStatusChangedEvent();

  try {
    const updatedAt = await userDataCloudRepository.pushSnapshot(snapshot);
    userDataLocalRepository.saveCloudSyncMeta({
      cloudEnabled: true,
      lastCloudSyncAt: updatedAt,
      lastSyncedSnapshotHash: snapshotHash,
      lastSyncStatus: "success",
      lastSyncError: null,
    });
    emitCloudSyncStatusChangedEvent();
  } catch (error) {
    const message = syncErrorMessage(error);
    userDataLocalRepository.saveCloudSyncMeta({
      lastSyncStatus: "error",
      lastSyncError: message,
    });
    emitCloudSyncStatusChangedEvent();
    throw error;
  }
}
