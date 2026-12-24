import { PropsWithChildren } from "react";
import { useLaunch } from "@tarojs/taro";
import { flushObservations } from "./services/playObservations";
import { initializeCloudSync } from "./services/user-data/sync/userDataSyncService";

import "./app.scss";

if (process.env.TARO_ENV === "h5") {
  require("./styles/desktop.scss");
}

const CLOUD_SYNC_START_DELAY_MS = 1200;

function App({ children }: PropsWithChildren) {
  useLaunch(() => {
    setTimeout(() => {
      void initializeCloudSync()
        .then(flushObservations)
        .catch(() => {
          // cloud backup should never block local usage
        });
    }, CLOUD_SYNC_START_DELAY_MS);
    console.log("App launched.");
  });

  // children 是将要会渲染的页面
  return children;
}

export default App;
