import { describe, expect, test } from "bun:test"

import { buildRawEmail, fromBase64Url, plainTextOf, toBase64Url } from "./gmail-format"

describe("buildRawEmail", () => {
  test("builds plain-text UTF-8 with an encoded subject and no header injection", () => {
    const message = fromBase64Url(
      buildRawEmail({
        to: ["a@example.com\r\nBcc: evil@example.com"],
        subject: "Héllo",
        body: "line one\nline two",
      }),
    )

    expect(message).toContain("To: a@example.com Bcc: evil@example.com")
    expect(message).not.toContain("\r\nBcc:")
    expect(message).toContain("Subject: =?UTF-8?B?")
    expect(message).toContain("\r\n\r\nline one\r\nline two")
  })
})

describe("plainTextOf", () => {
  test("prefers the text part, else reduces HTML", () => {
    expect(
      plainTextOf({
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/html", body: { data: toBase64Url("<p>Hi <b>there</b></p>") } },
          { mimeType: "text/plain", body: { data: toBase64Url("Hi there") } },
        ],
      }),
    ).toBe("Hi there")

    expect(
      plainTextOf({ mimeType: "text/html", body: { data: toBase64Url("<p>A&amp;B</p>") } }),
    ).toBe("A&B")
  })
})
