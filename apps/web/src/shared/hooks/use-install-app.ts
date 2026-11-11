import { useSyncExternalStore } from "react"

import {
  type InstallState,
  installState,
  SERVER_INSTALL_STATE,
  subscribeInstall,
} from "@/shared/lib/install-app"

/** How the app can be installed right now; changes when the browser offers or the app installs. */
export function useInstallApp(): InstallState {
  return useSyncExternalStore(subscribeInstall, installState, () => SERVER_INSTALL_STATE)
}
