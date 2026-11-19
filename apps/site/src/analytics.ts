import type { CaptureOptions, PostHog, Properties } from "posthog-js/dist/module.full.no-external"

import {
  clearAnalyticsSession,
  rememberAnalyticsSession,
  startAnalyticsSession,
} from "./analytics-session"
import { siteAttribution } from "./attribution"

const ACTIONS = [
  "home",
  "about",
  "privacy",
  "sign_in",
  "checkout",
  "get_access",
  "join_waitlist",
  "waitlist_started",
  "waitlist_submitted",
  "waitlist_failed",
] as const

type SiteAction = (typeof ACTIONS)[number]

type PendingAction = { action: SiteAction; timestamp: Date }

let siteAnalytics: PostHog | undefined
let pendingActions: PendingAction[] | undefined
let journeySessionId: string | undefined

function allowedAction(value: string): value is SiteAction {
  return ACTIONS.some((action) => action === value)
}

function sitePage(path: string): "/" | "/about" | "/privacy" {
  if (path === "/about" || path === "/about.html") return "/about"

  if (path === "/privacy" || path === "/privacy.html") return "/privacy"

  return "/"
}

function captureSiteEvent(
  analytics: PostHog,
  event: "vex_site_action" | "vex_site_leave" | "vex_site_view",
  properties?: Properties,
  options?: Pick<CaptureOptions, "send_instantly" | "timestamp" | "transport">,
): void {
  // Keep site events on the capture endpoint that works after remote config loads.
  analytics.capture(event, properties, { ...options, _url: `${analytics.config.api_host}/e/` })
}

/** Tracks a known site action before it can change the page. */
export function trackSiteAction(action: SiteAction, timestamp = new Date()): void {
  if (siteAnalytics) {
    captureSiteEvent(
      siteAnalytics,
      "vex_site_action",
      { action },
      { send_instantly: true, timestamp },
    )
    const sessionId = siteAnalytics.get_session_id()

    if (sessionId) rememberAnalyticsSession(sessionId)

    return
  }

  if (pendingActions && pendingActions.length < 10) pendingActions.push({ action, timestamp })
}

function onClick(event: MouseEvent): void {
  if (!(event.target instanceof Element)) return

  const action = event.target
    .closest("[data-analytics-action]")
    ?.getAttribute("data-analytics-action")

  if (action && allowedAction(action)) trackSiteAction(action)
}

function trackSitePresence(analytics: PostHog): void {
  let visibleSince: number | null = null

  const report = () => {
    if (visibleSince === null) return

    const visibleMs = Math.round(performance.now() - visibleSince)

    // A navigation may fire several lifecycle events for the same interval.
    visibleSince = null
    window.removeEventListener("beforeunload", report)
    captureSiteEvent(
      analytics,
      "vex_site_leave",
      { visible_ms: visibleMs },
      // The SDK uses keepalive for this small request so delivery can continue after navigation.
      { send_instantly: true, transport: "fetch" },
    )
  }

  const start = () => {
    if (visibleSince !== null) return

    visibleSince = performance.now()
    // Some navigations discard the page before it can report that it is hidden.
    window.addEventListener("beforeunload", report)
  }

  if (!document.hidden) start()

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) report()
    else start()
  })
  window.addEventListener("pagehide", report)
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return

    if (!document.hidden) start()

    captureSiteEvent(analytics, "vex_site_view")
  })
}

/** Loads the recorder after the page starts and counts the public landing page. */
export async function startSiteAnalytics(): Promise<void> {
  if (
    navigator.doNotTrack === "1" ||
    ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true)
  ) {
    clearAnalyticsSession()

    return
  }

  const sessionId = startAnalyticsSession()
  const landedAt = new Date()
  const actions: PendingAction[] = []

  journeySessionId = sessionId

  pendingActions = actions
  document.addEventListener("click", onClick, { capture: true, passive: true })

  try {
    await initializeSiteAnalytics(actions, sessionId, landedAt)
  } finally {
    pendingActions = undefined

    if (!siteAnalytics) {
      journeySessionId = undefined
      clearAnalyticsSession()
      document.removeEventListener("click", onClick, true)
    }
  }
}

async function initializeSiteAnalytics(
  actions: PendingAction[],
  sessionId: string,
  landedAt: Date,
): Promise<void> {
  const response = await fetch("/api/analytics", {
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  })

  if (!response.ok) return

  const config = await response.json()

  if (
    !config ||
    typeof config.token !== "string" ||
    !config.token.startsWith("phc_") ||
    (config.host !== "https://us.i.posthog.com" && config.host !== "https://eu.i.posthog.com")
  )
    return

  rememberAnalyticsSession(sessionId)

  const { default: posthog } = await import("posthog-js/dist/module.full.no-external")
  const path = sitePage(location.pathname)
  const page = `https://tryvex.cc${path}`
  const attribution = siteAttribution(location.search, document.referrer, navigator.userAgent)

  siteAnalytics = posthog.init(config.token, {
    api_host: config.host,
    bootstrap: { sessionID: sessionId },
    // Some browsers discard queued beacons. The SDK falls back to keepalive fetch.
    disable_beacon: true,
    // The recorder already batches and compresses its frames. Send them without
    // another queue or compression pass so the request can start during unload.
    request_batching: false,
    disable_compression: true,
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_performance: false,
    disable_surveys: true,
    disable_product_tours: true,
    disable_web_experiments: true,
    enable_recording_console_log: false,
    cross_subdomain_cookie: false,
    person_profiles: "never",
    persistence: "sessionStorage",
    save_referrer: false,
    save_campaign_params: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      maskAllElementAttributes: true,
      blockSelector:
        "img, picture, video, audio, canvas, iframe, object, embed, svg image, input[type=file], [contenteditable]",
      captureCanvas: { recordCanvas: false },
      recordBody: false,
      recordHeaders: false,
      recordCrossOriginIframes: false,
      maskCapturedNetworkRequestFn: (request) =>
        request.method ? null : { ...request, name: page },
    },
    before_send: (event) => {
      if (!event) return null

      const properties = event.properties ?? {}
      const common = {
        token: properties.token,
        distinct_id: properties.distinct_id,
        $session_id: properties.$session_id,
        $window_id: properties.$window_id,
        $lib: properties.$lib,
        $lib_version: properties.$lib_version,
        $geoip_disable: true,
        $process_person_profile: false,
        $current_url: page,
        surface: "site",
      }

      if (event.event === "vex_site_view") {
        return { ...event, properties: { ...common, ...attribution, page: path } }
      }

      if (event.event === "vex_site_action") {
        const action = ACTIONS.find((candidate) => candidate === properties.action)

        if (!action) return null

        return { ...event, properties: { ...common, page: path, action } }
      }

      if (event.event === "vex_site_leave") {
        if (!Number.isSafeInteger(properties.visible_ms)) return null

        return {
          ...event,
          properties: { ...common, page: path, visible_ms: properties.visible_ms },
        }
      }

      if (event.event !== "$snapshot") return null

      return {
        ...event,
        properties: {
          ...common,
          $snapshot_data: properties.$snapshot_data,
          $snapshot_bytes: properties.$snapshot_bytes,
          $snapshot_host: "tryvex.cc",
        },
      }
    },
  })

  if (!siteAnalytics) return

  siteAnalytics.onSessionId(rememberAnalyticsSession)
  captureSiteEvent(siteAnalytics, "vex_site_view", undefined, {
    send_instantly: true,
    timestamp: landedAt,
  })

  for (const { action, timestamp } of actions) trackSiteAction(action, timestamp)

  trackSitePresence(siteAnalytics)
}

/** Shares the recording's session ID with the signup request to measure site conversion. */
export function siteAnalyticsSession(): string | undefined {
  return siteAnalytics?.get_session_id() || journeySessionId
}
