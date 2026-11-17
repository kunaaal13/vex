import type { BotLook, OrbFinish } from "@vex/protocol/bot-avatars"
import { scaleCounts, scaleRadii } from "thinking-orbs"
import { MODE_FRAMES, resolvePreset } from "thinking-orbs/engine"

import { orbVisualFor } from "./orb-visual"

/** Decode the persisted identity without changing its family or detail. */
export function avatarLook(avatar: BotLook) {
  const { state, variant, detail, finish } = orbVisualFor(avatar)

  return { state, variant, detail, finish }
}

/** Resolve saved geometry independently of display size. */
export function avatarProfile(avatar: BotLook) {
  const { state, variant, detail, finish, settings, options } = orbVisualFor(avatar)
  const preset = resolvePreset(state, 64)
  const opts = {
    ...scaleRadii(scaleCounts(preset.opts, settings.dots), settings.dotSize * 1.22),
    ...options,
  }

  return {
    state,
    variant,
    detail,
    finish,
    speed: preset.speed,
    frame: (time: number) => MODE_FRAMES[preset.mode](64, time, opts),
  }
}

/** Allocate real display pixels rather than stretching a fixed-size bitmap. */
export function avatarPixels(size: number, dpr: number): number {
  return Math.max(1, Math.round(size * dpr))
}

/** Frequent small faces keep their geometry but skip the GPU material. */
export function avatarUsesMetal(size: number, advanced: boolean, finish: OrbFinish): boolean {
  return size >= 40 && advanced && finish !== "stock"
}
