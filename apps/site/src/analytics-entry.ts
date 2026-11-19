import { startSiteAnalytics } from "./analytics"

void startSiteAnalytics().catch(() => console.warn("posthog could not start"))
