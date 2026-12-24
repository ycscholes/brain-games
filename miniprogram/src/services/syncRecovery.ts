import { flushObservations, observationStatus } from "./playObservations";
import { readCloudSyncMeta } from "./user-data/local/cloudSyncMetaStore";
import { initializeCloudSync } from "./user-data/sync/userDataSyncService";

const delays = [5000, 15000, 60000];
let retry: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

export function reconnect(attempt = 0): Promise<void> {
  if (running) return running;
  clearTimeout(retry);
  running = (async () => {
    try {
      await initializeCloudSync();
      await flushObservations();
    } finally {
      running = undefined;
      const meta = readCloudSyncMeta();
      if (
        process.env.TARO_ENV === "weapp" &&
        attempt < delays.length &&
        (meta.lastSyncStatus === "error" || observationStatus().pending > 0)
      ) {
        retry = setTimeout(() => void reconnect(attempt + 1).catch(() => {}), delays[attempt]);
      }
    }
  })();
  return running;
}
