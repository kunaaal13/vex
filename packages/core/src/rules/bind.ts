import type { ActionCategory, PermissionEffect } from "@vex/core/protocol/permissions"
import { classifyToolCall } from "@vex/core/rules/classify"
import { compileStandingRule } from "@vex/core/rules/standing-match"
import { RULE_TOOLS } from "@vex/core/tools/builtin-catalog"
import type { ToolDef } from "@vex/core/tools/schema"

/**
 * Binds a plain-English rule to something the gate can check on its own: the tool the words name,
 * or a target (an address, a URL, a path), or, for a Never rule only, a category. A rule that binds
 * to none of these is prose the gate cannot enforce, so it is refused rather than saved.
 */

/** What a rule was bound to, or the plain sentence explaining why it cannot be saved. */
export type RuleBinding =
  | {
      ok: true
      /** The one tool the rule is about, when its words name one. */
      toolPattern: string | null
      /** Every target the words name; a rule naming three addresses is bound to all three. */
      targetGlobs: readonly string[]
      /**
       * The category to display and to revoke by: the tool's own when the words name one, else the
       * category the words are about. Never read back as a matcher, because a category can depend
       * on a call's arguments, so the pattern is what narrows a rule about a tool.
       */
      category: ActionCategory
    }
  | { ok: false; reason: string }

/** Words that describe the rule rather than the action it is about. */
const SKIP_WORDS = new Set([
  "a",
  "all",
  "allow",
  "allowed",
  "always",
  "an",
  "and",
  "any",
  "ask",
  "block",
  "can",
  "do",
  "for",
  "i",
  "in",
  "is",
  "it",
  "let",
  "me",
  "my",
  "never",
  "of",
  "on",
  "or",
  "please",
  "the",
  "to",
  "you",
])

/** Crude but symmetric: "saving", "saves" and "save" all become "sav". */
function stem(word: string): string {
  return word.replace(/(ing|ed|es|s|e)$/u, "")
}

function stemsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length > 1 && !SKIP_WORDS.has(word))
    .map(stem)
}

/**
 * One tool the words could mean, with how well its description backs them up. A tool is a candidate
 * only when every word of its own name appears in the rule: "saving skills" names `skill_save`, and
 * "deleting files" does not name `file_create`, however much the two share the word for files.
 */
interface Candidate {
  def: ToolDef
  score: number
}

function scoreTool(def: ToolDef, tokens: readonly string[]): Candidate | null {
  const name = stemsOf(def.name)

  if (!name.every((word) => tokens.includes(word))) return null

  const rest = new Set(stemsOf(def.description))
  let score = name.length * 2

  for (const token of tokens) {
    if (!name.includes(token) && rest.has(token)) score += 1
  }

  return { def, score }
}

/** A rule names one kind of target, so words naming a second kind are refused rather than half-saved. */
const MIXED_TARGET_KINDS_REFUSED =
  "That rule names a target of one kind and a target of another, so I did not save it. A rule covers one kind of target — addresses, links, domains or paths — so save one rule for each."

/** An allow covers what sits inside the folder it names, so a file beside that folder needs its own rule. */
const FILE_BESIDE_FOLDER_REFUSED =
  "That rule names a file that does not sit inside the folder it also names, so I did not save it. An allow covers what is inside a folder, so save one rule for the folder and one for the file."

/** A rule stored with a target too long to read back would hide every rule, so it is never saved. */
const TARGET_TOO_LONG_REFUSED =
  "That target is too long to save as a rule, so I did not save it. Name the folder it sits in instead."

/**
 * Binds one plain-English rule to a tool, a target or (for a Never) a category. Returns the reason
 * it cannot be bound when nothing the gate holds matches the words. Pure.
 */
export function bindStandingRule(
  policy: string,
  opts: { effect: PermissionEffect; tools?: readonly ToolDef[] | undefined },
): RuleBinding {
  const compiled = compileStandingRule(policy, opts.effect)

  if (compiled.mixedTargetKinds) return { ok: false, reason: MIXED_TARGET_KINDS_REFUSED }

  if (compiled.droppedFileNames) return { ok: false, reason: FILE_BESIDE_FOLDER_REFUSED }

  if (compiled.tooLongTarget) return { ok: false, reason: TARGET_TOO_LONG_REFUSED }

  const tokens = [...new Set(stemsOf(policy))]
  const ranked = (opts.tools ?? RULE_TOOLS)
    .map((def) => scoreTool(def, tokens))
    .filter((candidate): candidate is Candidate => candidate !== null)
    .toSorted((left, right) => right.score - left.score)

  const best = ranked[0]

  // A Never that names a target is a wall around that target, whichever tool reaches it: "never
  // create files in ~/taxes" names `file_create`, but a shell redirect or a connector write into
  // ~/taxes is the same thing it forbids. Binding it to the one tool would let every other tool in.
  if (opts.effect === "deny" && compiled.targetGlobs.length > 0) {
    return {
      ok: true,
      toolPattern: null,
      targetGlobs: compiled.targetGlobs,
      category: best ? classifyToolCall(best.def, {}).category : compiled.category,
    }
  }

  if (best) {
    const tied = ranked.filter((candidate) => candidate.score === best.score)

    if (tied.length > 1) {
      const names = tied.map((candidate) => candidate.def.name).join(", ")

      return {
        ok: false,
        reason: `That could mean any of ${names}, so I did not save it. Name the one action you mean.`,
      }
    }

    return {
      ok: true,
      toolPattern: best.def.name,
      targetGlobs: compiled.targetGlobs,
      category: classifyToolCall(best.def, {}).category,
    }
  }

  if (compiled.targetGlobs.length > 0) {
    return {
      ok: true,
      toolPattern: null,
      targetGlobs: compiled.targetGlobs,
      category: compiled.category,
    }
  }

  // A Never rule is safe to bind by category: the worst case is that it blocks more than the
  // person meant, which takes permission away. An Always rule never gets this shortcut.
  if (opts.effect === "deny" && compiled.category !== "general") {
    return { ok: true, toolPattern: null, targetGlobs: [], category: compiled.category }
  }

  return {
    ok: false,
    reason:
      'I could not tell which action this rule is about, so I did not save it. Name the action, like "always allow saving skills" or "never send email to alice@example.com". If it names a connector tool, check that the server is connected.',
  }
}
