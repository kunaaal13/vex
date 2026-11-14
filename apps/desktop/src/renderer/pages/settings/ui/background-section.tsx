import { cn } from "cn"
import { useEffect, useRef, useState } from "react"

import { useTheme } from "@/shared/hooks/use-theme"
import {
  backgroundEffectUrl,
  clearBackgroundEffectUrl,
  renderBackgroundEffect,
} from "@/shared/lib/background-effects"
import {
  BACKGROUND_EFFECT_DESCRIPTIONS,
  BACKGROUND_EFFECT_LABELS,
  BACKGROUND_EFFECTS,
  type BackgroundEffect,
} from "@/shared/lib/background-effects-types"
import { shownVariant } from "@/shared/lib/theme"
import { Button } from "@/shared/ui/button"
import { FileImage, X } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

/** The image the user picked, and the effects rendered from it. */
interface Picked {
  file: File
  /** Bumped when a new file is chosen, so the worker's cache keys do not collide. */
  revision: number
}

/**
 * The background image behind the app, and the treatment applied to it.
 *
 * The image is read once and every effect is rendered from the decoded copy in a worker, so
 * flipping between treatments is a cache lookup rather than a decode. Nothing is uploaded: the
 * file stays on this computer, and the rendered PNG is an object URL that lives as long as the
 * choice does.
 */
export function BackgroundSection() {
  const { theme } = useTheme()
  const light = shownVariant(theme) === "light"
  const input = useRef<HTMLInputElement>(null)

  const [picked, setPicked] = useState<Picked | null>(null)
  const [effect, setEffect] = useState<BackgroundEffect>("none")
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!picked) return undefined

    let cancelled = false

    const sourceKey = `${picked.file.name}:${picked.revision}`

    void renderBackgroundEffect(sourceKey, picked.file, effect, light)
      .then((blob) => {
        if (cancelled) return

        setPreview(backgroundEffectUrl(blob))
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cancelled) return

        setError(cause instanceof Error ? cause.message : "Could not render that effect.")
      })

    return () => {
      cancelled = true
    }
  }, [picked, effect, light])

  // The object URL outlives the component only as long as the choice does.
  useEffect(() => () => clearBackgroundEffectUrl(), [])

  const choose = (file: File | undefined) => {
    if (!file) return

    setPicked({ file, revision: Date.now() })
    setEffect("none")
  }

  const clear = () => {
    setPicked(null)
    setPreview(null)
    setError(null)
    clearBackgroundEffectUrl()

    if (input.current) input.current.value = ""
  }

  return (
    <SettingsSection title="Background">
      <SettingsCard>
        <SettingsRow
          title="Image"
          description={
            picked
              ? `${picked.file.name}, treated on this computer. Never uploaded.`
              : "A picture behind the app, treated on this computer. Never uploaded."
          }
          control={
            <div className="flex items-center gap-2">
              {picked ? (
                <Button variant="ghost" size="sm" onClick={clear}>
                  <X aria-hidden="true" />
                  Remove
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
                <FileImage aria-hidden="true" />
                {picked ? "Replace" : "Choose"}
              </Button>
            </div>
          }
        >
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={(event) => choose(event.target.files?.[0])}
          />
          {preview ? (
            <img
              src={preview}
              alt=""
              className="mt-3 max-h-40 w-full rounded-lg border border-border object-cover"
            />
          ) : null}
          {error ? (
            <p className="mt-2 text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </SettingsRow>
        <SettingsRow
          title="Effect"
          description={
            picked
              ? BACKGROUND_EFFECT_DESCRIPTIONS[effect]
              : "Pick an image first; each treatment is rendered from it."
          }
          control={
            <div className="flex flex-wrap gap-1.5">
              {BACKGROUND_EFFECTS.map((option) => (
                <Button
                  key={option}
                  size="xs"
                  variant={option === effect ? "secondary" : "ghost"}
                  disabled={!picked}
                  aria-pressed={option === effect}
                  className={cn(option === effect && "font-medium")}
                  onClick={() => setEffect(option)}
                >
                  {BACKGROUND_EFFECT_LABELS[option]}
                </Button>
              ))}
            </div>
          }
        />
      </SettingsCard>
    </SettingsSection>
  )
}
