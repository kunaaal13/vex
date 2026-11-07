import type { PageId, PageRef } from "@kriyabot/protocol/pages"
import { MAX_PAGE_BYTES } from "@kriyabot/protocol/pages"
import { isString } from "@kriyabot/shared/guards"

import type { BotPage } from "./pages"

/** Pages bots published, in R2 (the `BLOBS` bucket) under the owner's prefix. Effectful. */

/** The R2 key of a user's page. `userId` must come from a verified session or DO name. */
export function pageKey(userId: string, id: PageId): string {
  return `u/${userId}/pages/${id}`
}

/** Stores a page as `text/html`; it is only ever served with `PAGE_CSP`. */
export async function putPage(bucket: R2Bucket, userId: string, page: BotPage): Promise<PageRef> {
  const id = crypto.randomUUID()

  await bucket.put(pageKey(userId, id), page.bytes, {
    httpMetadata: { contentType: "text/html; charset=utf-8" },
    customMetadata: { title: page.title },
  })

  return { id, title: page.title, size: page.bytes.byteLength }
}

/** A stored page with its body, or null when it is not there or its metadata is not ours. */
export async function getPage(
  bucket: R2Bucket,
  userId: string,
  id: PageId,
): Promise<{ ref: PageRef; body: R2ObjectBody } | null> {
  const object = await bucket.get(pageKey(userId, id))
  const title = object?.customMetadata?.title

  if (!object || !isString(title) || object.size > MAX_PAGE_BYTES) return null

  return { ref: { id, title, size: object.size }, body: object }
}
