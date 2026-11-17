import { app } from "electron"

/**
 * Keeps WebRTC off direct UDP in every window the app opens: STUN goes, and peers or TURN servers
 * are reached only over TCP. The app itself uses no WebRTC; this is defence in depth for bot views,
 * whose frame page already takes WebRTC away (`VIEW_FRAME_HTML` in `@vex/core/attachments/view-frame`).
 * Call once at startup, before any window opens.
 */
export function limitWebRtc(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp")
  })
}
