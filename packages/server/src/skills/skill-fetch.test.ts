import { afterEach, expect, test } from "bun:test"

import { sha256 } from "@vex/core/skills/skill-bundle"
import { SkillSourceError } from "@vex/core/skills/skill-ref"

import { fetchSkillBundle } from "./skill-fetch"

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

const SKILL = "---\nname: notes\ndescription: Take notes.\n---\nWrite notes.\n"

/** A fetch stub that answers DNS with a public address and each page from `pages`. */
function stubSite(pages: Record<string, () => Response>) {
  const asked: string[] = []

  const answer = (url: string, follow: boolean): Response => {
    asked.push(url)

    const response = pages[url]?.() ?? new Response("missing", { status: 404 })
    const location = response.headers.get("location")

    // Like the real fetch, follow a redirect unless the caller asked for it by hand.
    return follow && location ? answer(new URL(location, url).href, follow) : response
  }

  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()

      if (url.startsWith("https://cloudflare-dns.com/dns-query?")) {
        return Response.json({ Answer: [{ type: 1, data: "203.0.113.7" }] })
      }

      return answer(url, init?.redirect !== "manual")
    },
    { preconnect: realFetch.preconnect },
  )

  return asked
}

async function index(url: string) {
  const digest = `sha256:${await sha256(new TextEncoder().encode(SKILL))}`

  return {
    $schema: "https://agentskills.io/index/0.2",
    skills: [{ name: "notes", type: "skill-md", url, digest }],
  }
}

test("a site skill is read when every hop stays public", async () => {
  const listing = await index("/skills/notes.md")

  stubSite({
    "https://skills-ok.example/.well-known/agent-skills/index.json": () => Response.json(listing),
    "https://skills-ok.example/skills/notes.md": () => new Response(SKILL),
  })

  const bundle = await fetchSkillBundle({
    kind: "site",
    url: "https://skills-ok.example",
    skills: [],
  })

  expect(bundle.skills.map((skill) => skill.name)).toEqual(["notes"])
})

test("a site skill that redirects into a private network is never requested there", async () => {
  const listing = await index("/skills/notes.md")
  const asked = stubSite({
    "https://skills-bad.example/.well-known/agent-skills/index.json": () => Response.json(listing),
    "https://skills-bad.example/skills/notes.md": () =>
      new Response(null, { status: 302, headers: { location: "http://10.0.0.5/notes.md" } }),
  })

  expect(
    fetchSkillBundle({ kind: "site", url: "https://skills-bad.example", skills: [] }),
  ).rejects.toBeInstanceOf(SkillSourceError)
  await Bun.sleep(10)
  expect(asked.some((url) => url.includes("10.0.0.5"))).toBe(false)
})
