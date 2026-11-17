import type { ModelFacts } from "@vex/core/engines/models-schema"
import { isOwnKeyOf } from "@vex/core/utils/guards"

import { ATTACHMENT_TYPES, type AttachmentKind } from "./kinds"

/**
 * What a bot's engine and model can do with attached files. Pure and browser-safe: the composer
 * uses it to limit the picker, the engines use the same rules to build each turn's parts.
 */

/** API engines (AI SDK) by id, with whether their provider reads PDFs as raw files. */
const API_ENGINES = {
  "workers-ai": { rawPdfs: false },
  anthropic: { rawPdfs: true },
  openai: { rawPdfs: true },
  google: { rawPdfs: true },
  openrouter: { rawPdfs: false },
} as const satisfies Readonly<Record<string, { rawPdfs: boolean }>>

/** CLI engines: files are written into the bot's folder (sandbox or local runner). */
const CLI_ENGINES = new Set(["codex", "claude-code"])

/**
 * Workers AI models that take images, by id: the fallback when models.dev does not know the model
 * (the Workers AI catalog does not say which models see). Any other model gets a note instead.
 */
const WORKERS_AI_VISION =
  /(vision|llava|gemma-3|llama-4|mistral-small-3\.1|kimi-k2\.5|qwen2\.5-vl|qwen3-vl)/i

/** What a turn's model takes as raw bytes; everything else becomes text or a note. */
export interface AttachmentCaps {
  images: boolean
  pdfs: boolean
}

/** Whether a model sees images: models.dev's input modalities when known, else today's rule. */
function seesImages(engineId: string, model: string, facts: ModelFacts | null): boolean {
  if (facts) return facts.input.image

  return engineId === "workers-ai" ? WORKERS_AI_VISION.test(model) : true
}

/**
 * Raw-file capabilities of an API engine's model (CLI engines read files from disk instead).
 * `facts` (models.dev) decides images and raw PDFs when known; without it the old rules apply.
 */
export function attachmentCaps(
  engineId: string,
  model: string,
  facts: ModelFacts | null = null,
): AttachmentCaps {
  const rawPdfs = isOwnKeyOf(API_ENGINES, engineId) && API_ENGINES[engineId].rawPdfs

  return {
    images: seesImages(engineId, model, facts),
    pdfs: facts ? rawPdfs && facts.input.pdf : rawPdfs,
  }
}

/** What the composer may offer for one bot. */
export interface AttachmentSupport {
  /** The model sees images. */
  images: boolean
  /** PDFs reach the model: as files, or converted to text. */
  pdf: boolean
  /** Text, CSV, Markdown, JSON and spreadsheets reach the model (inlined or converted). */
  files: boolean
  /** Audio reaches the model (as a Whisper transcript, or as a file for CLI agents). */
  audio: boolean
  /** Video reaches the model (CLI agents only: the file is in their folder). */
  video: boolean
  /** For the file input's `accept`: only the types this bot can use. */
  accept: string
  /** Why the picker is disabled (plain words for a tooltip), or null when files work. */
  reason: string | null
  /** A short hint when some types are left out (e.g. images on a text-only model), else null. */
  hint: string | null
}

/** Allowed MIME types of the given kinds, joined for `accept`. */
function acceptFor(kinds: ReadonlySet<AttachmentKind>): string {
  return Object.entries(ATTACHMENT_TYPES)
    .flatMap(([mime, kind]) => (kinds.has(kind) ? [mime] : []))
    .join(",")
}

const NOTHING: AttachmentSupport = {
  images: false,
  pdf: false,
  files: false,
  audio: false,
  video: false,
  accept: "",
  reason: "This bot's engine cannot read attached files. Pick another engine in its settings.",
  hint: null,
}

/**
 * What `engineId` with `model` can do with attachments. CLI engines get every type (files land
 * in the bot's folder). API engines read text, PDFs, spreadsheets and audio as text everywhere,
 * so the picker stays on; images only for models that see (models.dev `facts` when known), and
 * video never.
 */
export function attachmentSupport(
  engineId: string,
  model: string,
  facts: ModelFacts | null = null,
): AttachmentSupport {
  if (CLI_ENGINES.has(engineId)) {
    return {
      images: true,
      pdf: true,
      files: true,
      audio: true,
      video: true,
      accept: acceptFor(new Set(["image", "pdf", "text", "spreadsheet", "audio", "video"])),
      reason: null,
      hint: null,
    }
  }

  if (!isOwnKeyOf(API_ENGINES, engineId)) return NOTHING

  const { images } = attachmentCaps(engineId, model, facts)
  const kinds = new Set<AttachmentKind>(["pdf", "text", "spreadsheet", "audio"])

  if (images) kinds.add("image")

  return {
    images,
    pdf: true,
    files: true,
    audio: true,
    video: false,
    accept: acceptFor(kinds),
    reason: null,
    hint: images
      ? null
      : "This model reads text only: attach documents, data or audio, or pick a vision model for images.",
  }
}
