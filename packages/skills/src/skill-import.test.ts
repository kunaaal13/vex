import { describe, expect, test } from "bun:test"

import {
  type ArchiveFile,
  findSkills,
  isSafeSkillPath,
  parseTar,
  pickSkills,
  skillDigest,
  stripRoot,
} from "./skill-bundle"
import { parseSkillRef, skillSource } from "./skill-ref"

const encoder = new TextEncoder()

const skillMd = (name: string) =>
  `---\nname: ${name}\ndescription: Does ${name} things\n---\n\nSteps for ${name}.\n`

const file = (path: string, text: string): ArchiveFile => ({ path, bytes: encoder.encode(text) })

/** A minimal ustar archive (512-byte headers), enough for `parseTar`. */
function tar(entries: { path: string; text: string; type?: string }[]): Uint8Array {
  const blocks: Uint8Array[] = []

  for (const entry of entries) {
    const body = encoder.encode(entry.text)
    const header = new Uint8Array(512)

    header.set(encoder.encode(entry.path).slice(0, 100), 0)
    header.set(encoder.encode(body.length.toString(8).padStart(11, "0")), 124)
    header[156] = (entry.type ?? "0").codePointAt(0) ?? 48
    blocks.push(header)

    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512)

    padded.set(body)
    blocks.push(padded)
  }

  blocks.push(new Uint8Array(1024))

  const out = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0))
  let at = 0

  for (const block of blocks) {
    out.set(block, at)
    at += block.length
  }

  return out
}

describe("parseSkillRef", () => {
  test("reads npx skills add commands, never running them", () => {
    expect(parseSkillRef("npx skills add owner/repo --skill code-review -y")).toEqual({
      kind: "github",
      owner: "owner",
      repo: "repo",
      skills: ["code-review"],
    })
    expect(parseSkillRef("$ pnpm dlx skills@latest add owner/repo -s a b --agent claude")).toEqual({
      kind: "github",
      owner: "owner",
      repo: "repo",
      skills: ["a", "b"],
    })
  })

  test("reads GitHub links, shorthands, ssh and skills.sh pages", () => {
    expect(parseSkillRef("https://github.com/o/r/tree/main/skills/review")).toEqual({
      kind: "github",
      owner: "o",
      repo: "r",
      ref: "main",
      path: "skills/review",
      skills: [],
    })
    expect(parseSkillRef("https://github.com/o/r/blob/v1/skills/review/SKILL.md")).toMatchObject({
      ref: "v1",
      path: "skills/review",
    })
    expect(parseSkillRef("o/r@pdf")).toMatchObject({ owner: "o", repo: "r", skills: ["pdf"] })
    expect(parseSkillRef("git@github.com:o/r.git")).toMatchObject({ owner: "o", repo: "r" })
    expect(parseSkillRef("https://skills.sh/o/r/pdf")).toMatchObject({
      owner: "o",
      repo: "r",
      skills: ["pdf"],
    })
  })

  test("reads a domain as a site and rejects nonsense", () => {
    expect(parseSkillRef("developers.cloudflare.com")).toEqual({
      kind: "site",
      url: "https://developers.cloudflare.com",
      skills: [],
    })
    expect(() => parseSkillRef("hello")).toThrow("Could not read")
    expect(() => parseSkillRef("npx skills add")).toThrow("Paste an npx skills add command")
  })

  test("a source reads back to the same place", () => {
    const ref = parseSkillRef("https://github.com/o/r/tree/main/skills")

    expect(parseSkillRef(skillSource(ref))).toEqual(ref)
  })
})

describe("archives", () => {
  test("parseTar reads files and long names", () => {
    const long = `${"deep/".repeat(25)}SKILL.md`

    const { files } = parseTar(
      tar([
        { path: "repo-main/skills/a/SKILL.md", text: skillMd("a") },
        { path: "././@LongLink", text: long, type: "L" },
        { path: "ignored", text: skillMd("long") },
      ]),
    )

    expect(files.map((entry) => entry.path)).toEqual(["repo-main/skills/a/SKILL.md", long])
    expect(stripRoot(files)[0]?.path).toBe("skills/a/SKILL.md")
  })

  test("every folder with a SKILL.md is a skill; binaries and junk are left out", async () => {
    const skills = await findSkills([
      file("skills/a/SKILL.md", skillMd("a")),
      file("skills/a/references/guide.md", "# Guide"),
      { path: "skills/a/assets/logo.png", bytes: new Uint8Array([137, 80, 78, 71, 0, 1]) },
      file("skills/b/SKILL.md", skillMd("b")),
      file("node_modules/x/SKILL.md", skillMd("x")),
      file("broken/SKILL.md", "no frontmatter"),
    ])

    expect(skills.map((skill) => skill.name)).toEqual(["a", "b"])
    expect(skills[0]?.files.map((entry) => entry.path)).toEqual(["SKILL.md", "references/guide.md"])
    expect(skills[0]?.skipped).toEqual(["assets/logo.png"])
  })

  test("a root SKILL.md only takes the standard resource folders", async () => {
    const [skill] = await findSkills([
      file("SKILL.md", skillMd("root")),
      file("references/a.md", "a"),
      file("src/index.ts", "code"),
    ])

    expect(skill?.files.map((entry) => entry.path)).toEqual(["SKILL.md", "references/a.md"])
  })

  test("the digest depends on the files, not their order", async () => {
    const a = { path: "SKILL.md", content: "x" }
    const b = { path: "references/r.md", content: "y" }

    expect(await skillDigest([a, b])).toBe(await skillDigest([b, a]))
    expect(await skillDigest([a, { ...b, content: "z" }])).not.toBe(await skillDigest([a, b]))
  })

  test("picking names what is there when nothing matches", async () => {
    const skills = await findSkills([file("a/SKILL.md", skillMd("alpha"))])

    expect(pickSkills(skills, ["alpha"]).map((skill) => skill.name)).toEqual(["alpha"])
    expect(() => pickSkills(skills, ["beta"])).toThrow("It has: alpha")
  })

  test("resource paths stay inside the skill folder", () => {
    expect(isSafeSkillPath("references/a.md")).toBe(true)
    expect(isSafeSkillPath("../escape.md")).toBe(false)
    expect(isSafeSkillPath("/etc/passwd")).toBe(false)
    expect(isSafeSkillPath("a//b")).toBe(false)
  })
})
