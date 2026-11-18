import { expect, test } from "bun:test"

import { mintPairToken, verifyPairToken } from "./pair-token"

const secret = "pair-token-test-secret-0123456789abcdef"
const token = () => mintPairToken(secret, "user_01JH8Z", "K7Q2-9XFD")

test("a minted pairing token carries its account and code", async () => {
  const minted = await token()

  expect(minted.startsWith("user_01JH8Z.K7Q2-9XFD.")).toBe(true)
  expect(await verifyPairToken(secret, minted)).toEqual({
    userId: "user_01JH8Z",
    code: "K7Q2-9XFD",
  })
})

test("a token for another account, another code, another secret or no signature is refused", async () => {
  const minted = await token()
  const [userId = "", code = "", signature = ""] = minted.split(".")

  expect(await verifyPairToken(secret, `user_02XXXX.${code}.${signature}`)).toBeNull()
  expect(await verifyPairToken(secret, `${userId}.ABCD-1234.${signature}`)).toBeNull()
  expect(await verifyPairToken("pair-token-test-secret-fedcba9876543210", minted)).toBeNull()
  expect(await verifyPairToken(secret, `${userId}.${code}`)).toBeNull()
  expect(await verifyPairToken(secret, `${minted}.extra`)).toBeNull()
  expect(await verifyPairToken(secret, `${userId}.${code}.not base64url!`)).toBeNull()
})
