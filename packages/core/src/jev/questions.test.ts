import { describe, expect, test } from "bun:test"

import { GREETING_ANSWER_KEYS, ORB_ANSWER_KEYS, greetingQuestions, orbQuestions } from "./questions"

const allQuestions = () => ({ ...orbQuestions(), ...greetingQuestions() })

describe("Jev questions", () => {
  test("orb question keys match the answer keys", () => {
    expect(Object.keys(orbQuestions()).toSorted()).toEqual(ORB_ANSWER_KEYS.toSorted())
  })

  test("greeting question keys match the answer keys", () => {
    expect(Object.keys(greetingQuestions()).toSorted()).toEqual(GREETING_ANSWER_KEYS.toSorted())
  })

  test("every criteria record is non-empty with non-empty string values", () => {
    for (const question of Object.values(allQuestions())) {
      if (!question.criteria) continue

      const values = Object.values(question.criteria)

      expect(values.length).toBeGreaterThan(0)

      for (const value of values) {
        expect(typeof value).toBe("string")
        expect(value.length).toBeGreaterThan(0)
      }
    }
  })

  test("a noul's criteria keys are only true and false", () => {
    for (const question of Object.values(allQuestions())) {
      if (question.type !== "noul" || !question.criteria) continue

      for (const key of Object.keys(question.criteria)) {
        expect(["true", "false"]).toContain(key)
      }
    }
  })

  test("variant criteria describe absolute situations without relative wording", () => {
    const criteria = orbQuestions().variant?.criteria ?? {}

    expect(Object.keys(criteria).toSorted()).toEqual(
      [
        "balanced",
        "bold",
        "dense",
        "delicate",
        "geometry1",
        "geometry2",
        "geometry3",
        "geometry4",
        "bloom",
        "signal",
      ].toSorted(),
    )

    for (const value of Object.values(criteria)) {
      const text = value.toLowerCase()

      expect(text).not.toContain("than")
      expect(text).not.toContain("fewer")
      expect(text).not.toContain("more")
      expect(text).not.toContain("densest")
    }
  })

  test("sensitive noul has exactly true and false criteria keys", () => {
    const sensitive = greetingQuestions().sensitive

    expect(sensitive?.type).toBe("noul")
    expect(Object.keys(sensitive?.criteria ?? {}).toSorted()).toEqual(["false", "true"])
    expect(sensitive?.instructions).toContain("`request`")
  })

  test("fits instructions name all eight styles and both state paths", () => {
    const fits = orbQuestions().fits
    const instructions = fits?.instructions.toLowerCase() ?? ""

    for (const word of [
      "active",
      "research",
      "analysis",
      "listening",
      "connection",
      "writing",
      "calm",
      "design",
    ]) {
      expect(instructions).toContain(word)
    }

    expect(instructions).toContain("`name`")
    expect(instructions).toContain("`role`")
  })

  test("no noul instruction uses unresolved or wrong-field wording", () => {
    for (const question of Object.values(allQuestions())) {
      if (question.type !== "noul") continue

      const instructions = question.instructions.toLowerCase()

      expect(instructions).not.toContain("offered")
      expect(instructions).not.toContain("description")
    }
  })

  test("tint has exactly the eight orb tints", () => {
    const tint = orbQuestions().tint

    expect(tint?.type).toBe("choice")
    const tints = ["slate", "azure", "teal", "jade", "amber", "rose", "violet", "lime"]

    expect(Object.keys(tint?.criteria ?? {}).toSorted()).toEqual(tints.toSorted())
  })

  test("each call returns an equal but distinct object", () => {
    for (const questions of [orbQuestions, greetingQuestions]) {
      const first = questions()
      const second = questions()

      expect(second).toEqual(first)
      expect(second).not.toBe(first)

      for (const key of Object.keys(first)) {
        expect(second[key]).not.toBe(first[key])
      }
    }
  })

  test("no instructions mention a prompt or output format", () => {
    for (const question of Object.values(allQuestions())) {
      expect(question.instructions.toLowerCase()).not.toContain("prompt")
      expect(question.instructions.toLowerCase()).not.toContain("output format")
    }
  })
})
