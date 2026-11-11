// Ported verbatim in logic from synara apps/web/src/components/chat/streamingMarkdownBlocks.ts
// presence checks go through @kriyabot/shared/guards.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.
//
// Purpose: Parses streaming assistant markdown block by block, reusing settled blocks' elements
//          so only the growing tail is re-parsed per token. The text splitting itself is in
//          shared/lib/streaming-markdown-blocks.ts.
// Layer: Web chat presentation logic
// Exports: useStreamingMarkdownChildren

import { isNull, isUndefined } from "@kriyabot/shared/guards"
import { cloneElement, isValidElement, type ReactNode, useState } from "react"

import {
  type StreamingMarkdownBlock,
  type StreamingMarkdownSplit,
  splitStreamingMarkdownBlocks,
} from "@/shared/lib/streaming-markdown-blocks"

/** One parsed block: its root children, plus the same children keyed for the whole text. */
interface ParsedStreamingMarkdownBlock {
  readonly block: StreamingMarkdownBlock
  readonly children: readonly ReactNode[]
  /** Per-tag element counts of all earlier blocks, which `keyed` was derived from. */
  readonly keyCountsBefore: string
  readonly keyed: readonly ReactNode[]
}

interface StreamingMarkdownChildren<Options extends object> {
  readonly text: string
  readonly splitBlocks: boolean
  readonly options: Options
  readonly parseBlock: (block: StreamingMarkdownBlock, options: Options) => readonly ReactNode[]
  readonly split: StreamingMarkdownSplit | null
  readonly blocks: readonly ParsedStreamingMarkdownBlock[]
  /** Root children of a single parse of `text`, keys included. */
  readonly children: readonly ReactNode[]
}

// hast-util-to-jsx-runtime keys each element `<tagName>-<index among its
// siblings with that tag name>`; text children carry no key.
const MARKDOWN_ELEMENT_KEY_PATTERN = /^(.+)-(\d+)$/

function markdownElementKey(child: ReactNode): RegExpExecArray | null {
  return isValidElement(child) && !isNull(child.key)
    ? MARKDOWN_ELEMENT_KEY_PATTERN.exec(child.key)
    : null
}

function serializeKeyCounts(counts: ReadonlyMap<string, number>): string {
  let serialized = ""

  for (const [name, count] of counts) serialized += `${name}:${count},`

  return serialized
}

// Re-keys a block's top-level elements to the keys a single parse of the whole
// text gives them: offset by the elements with the same tag in earlier blocks.
function keyBlockChildren(
  children: readonly ReactNode[],
  countsBefore: ReadonlyMap<string, number>,
): readonly ReactNode[] {
  if (countsBefore.size === 0) return children

  return children.map((child) => {
    const match = markdownElementKey(child)
    const base = match ? (countsBefore.get(match[1]!) ?? 0) : 0

    return match && base > 0 && isValidElement(child)
      ? cloneElement(child, { key: `${match[1]!}-${base + Number(match[2])}` })
      : child
  })
}

function addKeyCounts(children: readonly ReactNode[], counts: Map<string, number>): void {
  for (const child of children) {
    const match = markdownElementKey(child)

    if (match) counts.set(match[1]!, (counts.get(match[1]!) ?? 0) + 1)
  }
}

function shallowEqualObjects(previous: object, next: object): boolean {
  const previousEntries = Object.entries(previous)

  if (previousEntries.length !== Object.keys(next).length) return false

  const nextValues = new Map(Object.entries(next))

  return previousEntries.every(([key, value]) => nextValues.get(key) === value)
}

/**
 * Builds the root children of a single markdown parse of `text`. With
 * `splitBlocks`, settled blocks are parsed once and reused from `previous`
 * (same element objects, so React skips them too); only changed blocks, in
 * practice the streaming tail, go through `parseBlock`. Each block's children
 * are re-keyed and joined with the newline text nodes mdast-util-to-hast puts
 * between top-level siblings, so the result equals a single parse element for
 * element and switching `splitBlocks` off updates the same DOM in place.
 */
function buildStreamingMarkdownChildren<Options extends object>(
  previous: StreamingMarkdownChildren<Options> | null,
  text: string,
  splitBlocks: boolean,
  options: Options,
  parseBlock: (block: StreamingMarkdownBlock, options: Options) => readonly ReactNode[],
): StreamingMarkdownChildren<Options> {
  const reusable =
    !isNull(previous) &&
    previous.parseBlock === parseBlock &&
    shallowEqualObjects(previous.options, options)
      ? previous
      : null

  if (!isNull(reusable) && reusable.text === text && reusable.splitBlocks === splitBlocks) {
    return reusable
  }

  const split = splitBlocks ? splitStreamingMarkdownBlocks(text, reusable?.split ?? null) : null
  const blocks = split?.blocks ?? [{ text, offset: 0, line: 1 }]
  const counts = new Map<string, number>()
  const parsedBlocks: ParsedStreamingMarkdownBlock[] = []
  const children: ReactNode[] = []

  for (const [index, block] of blocks.entries()) {
    const cached = reusable?.blocks[index]

    const blockChildren =
      !isUndefined(cached) &&
      cached.block.offset === block.offset &&
      cached.block.text === block.text
        ? cached.children
        : parseBlock(block, options)

    const keyCountsBefore = serializeKeyCounts(counts)

    const keyed =
      !isUndefined(cached) &&
      cached.children === blockChildren &&
      cached.keyCountsBefore === keyCountsBefore
        ? cached.keyed
        : keyBlockChildren(blockChildren, counts)

    addKeyCounts(blockChildren, counts)
    parsedBlocks.push({ block, children: blockChildren, keyCountsBefore, keyed })

    if (children.length > 0 && keyed.length > 0) children.push("\n")

    children.push(...keyed)
  }

  return { text, splitBlocks, options, parseBlock, split, blocks: parsedBlocks, children }
}

/**
 * Hook form of `buildStreamingMarkdownChildren`. `parseBlock` should be a
 * module-level function; `options` is compared field by field.
 *
 * The previous result is kept in state and replaced during render when the inputs
 * change (React's "store information from previous renders" pattern). The extra
 * render that follows finds the cache current and returns at once.
 */
export function useStreamingMarkdownChildren<Options extends object>(
  text: string,
  splitBlocks: boolean,
  options: Options,
  parseBlock: (block: StreamingMarkdownBlock, options: Options) => readonly ReactNode[],
): readonly ReactNode[] {
  const [cache, setCache] = useState<StreamingMarkdownChildren<Options> | null>(null)

  const next = buildStreamingMarkdownChildren(cache, text, splitBlocks, options, parseBlock)

  if (next !== cache) {
    setCache(next)
  }

  return next.children
}
