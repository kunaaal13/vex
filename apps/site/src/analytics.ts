import type { PostHog } from "posthog-js/dist/module.full.no-external"

let siteAnalytics: PostHog | undefined

/** Loads the recorder after the page starts and counts the public landing page. */
export async function startSiteAnalytics(): Promise<void> {
  if (
    navigator.doNotTrack === "1" ||
    ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true)
  )
    return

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

  const { default: posthog } = await import("posthog-js/dist/module.full.no-external")
  const page = "https://tryvex.cc/"

  siteAnalytics = posthog.init(config.token, {
    api_host: config.host,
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

      if (event.event === "vex_site_view") return { ...event, properties: common }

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
  siteAnalytics?.capture("vex_site_view")
}

/** Shares the recording's session ID with the signup request to measure site conversion. */
export function siteAnalyticsSession(): string | undefined {
  return siteAnalytics?.get_session_id()
}
