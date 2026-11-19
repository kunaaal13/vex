import { useRouter } from "@tanstack/react-router"
import { isString } from "@vex/core/shared/guards"
import type { PostHog as PostHogClient } from "posthog-js/dist/module.full.no-external"
import { useEffect } from "react"

import type { SessionUser } from "@/shared/auth/session"
import { desktopBridge } from "@/shared/lib/desktop"

const APP_ACTIONS = [
  "open_search",
  "click_plan_usage",
  "new_chat",
  "pick_attachment",
  "record_voice",
  "send",
] as const

const MAX_PENDING_EVENTS = 32

interface AppEvent {
  name: "vex_screen_view" | "vex_app_action"
  properties: { screen: string; action?: (typeof APP_ACTIONS)[number] }
  timestamp: Date
}

/** Tracks resolved screens and records the signed-in renderer with private data masked. */
export function useAppAnalytics(config: SessionUser["analytics"]): void {
  const router = useRouter()
  const token = config?.token
  const host = config?.host
  const distinctId = config?.distinctId

  useEffect(() => {
    if (
      !token?.startsWith("phc_") ||
      (host !== "https://us.i.posthog.com" && host !== "https://eu.i.posthog.com") ||
      !distinctId ||
      navigator.doNotTrack === "1" ||
      ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true)
    )
      return undefined

    let disposed = false
    let analytics: PostHogClient | undefined
    let lastPath: string | undefined
    const pending: AppEvent[] = []

    const send = (client: PostHogClient, { name, properties, timestamp }: AppEvent) => {
      // Keep app events on the capture endpoint that works after remote config loads.
      client.capture(name, properties, { _url: `${host}/e/`, send_instantly: true, timestamp })
    }

    const capture = (name: AppEvent["name"], properties: AppEvent["properties"]) => {
      const event = { name, properties, timestamp: new Date() }

      if (analytics) {
        send(analytics, event)

        return
      }

      if (pending.length < MAX_PENDING_EVENTS) pending.push(event)
    }

    const screenViewed = (pathname: string) => {
      const screen = router.state.matches.at(-1)?.routeId

      if (!screen?.startsWith("/_authed") || pathname === lastPath) return

      lastPath = pathname
      capture("vex_screen_view", { screen })
    }

    const clicked = (event: MouseEvent) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return

      const control = event.target.closest("button[data-analytics-action]")
      const action = APP_ACTIONS.find(
        (candidate) => candidate === control?.getAttribute("data-analytics-action"),
      )
      const screen = router.state.matches.at(-1)?.routeId

      if (action && screen?.startsWith("/_authed") && !control?.matches("[aria-disabled=true]")) {
        capture("vex_app_action", { action, screen })
      }
    }

    screenViewed(router.state.location.pathname)
    document.addEventListener("click", clicked, { capture: true, passive: true })
    const unsubscribe = router.subscribe("onResolved", ({ pathChanged, toLocation }) => {
      if (pathChanged) screenViewed(toLocation.pathname)
    })

    const start = async () => {
      const { PostHog } = await import("posthog-js/dist/module.full.no-external")

      if (disposed) return

      const client = new PostHog()
      const surface = desktopBridge() ? "desktop" : "web"
      const page = "https://app.tryvex.cc/"

      client.init(token, {
        api_host: host,
        bootstrap: { distinctID: distinctId },
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        capture_heatmaps: false,
        capture_dead_clicks: false,
        capture_performance: false,
        enable_recording_console_log: false,
        disable_surveys: true,
        disable_product_tours: true,
        disable_web_experiments: true,
        cross_subdomain_cookie: false,
        person_profiles: "never",
        persistence: "memory",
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
            distinct_id: distinctId,
            $session_id: properties.$session_id,
            $window_id: properties.$window_id,
            $lib: properties.$lib,
            $lib_version: properties.$lib_version,
            $geoip_disable: true,
            $process_person_profile: false,
            $current_url: page,
            surface,
          }

          if (event.event === "vex_screen_view" || event.event === "vex_app_action") {
            const screen = properties.screen

            if (!isString(screen) || !Object.hasOwn(router.routesById, screen)) return null

            if (event.event === "vex_screen_view") {
              return { ...event, properties: { ...common, screen } }
            }

            const action = APP_ACTIONS.find((candidate) => candidate === properties.action)

            if (!action) return null

            return { ...event, properties: { ...common, screen, action } }
          }

          if (event.event !== "$snapshot") return null

          return {
            ...event,
            properties: {
              ...common,
              $snapshot_data: properties.$snapshot_data,
              $snapshot_bytes: properties.$snapshot_bytes,
              $snapshot_host: "app.tryvex.cc",
            },
          }
        },
      })

      analytics = client

      for (const event of pending) send(client, event)

      pending.length = 0
    }

    void start().catch(() => console.warn("posthog could not start"))

    return () => {
      disposed = true
      document.removeEventListener("click", clicked, true)
      unsubscribe()
      pending.length = 0
      void analytics?.shutdown().catch(() => console.warn("posthog could not stop"))
    }
  }, [router, token, host, distinctId])
}
