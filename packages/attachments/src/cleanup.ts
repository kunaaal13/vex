import { type StoredObject, orphanKeys } from "./sweep"

/** Deleting a user's unreferenced uploads from R2. Effectful. */

/** R2 deletes at most this many keys per call. */
const DELETE_BATCH = 1000

/** Every object under the user's attachments prefix, page by page. */
async function listUploads(bucket: R2Bucket, userId: string): Promise<StoredObject[]> {
  const objects: StoredObject[] = []
  let cursor: string | undefined

  do {
    const page = await bucket.list({
      prefix: `u/${userId}/attachments/`,
      ...(cursor ? { cursor } : {}),
    })

    objects.push(
      ...page.objects.map((object) => ({ key: object.key, uploaded: object.uploaded.getTime() })),
    )
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return objects
}

/**
 * Deletes the user's uploads (and their cached conversions) that are older than a day and that
 * no chat or room in `referenced` names. Returns how many objects went.
 */
export async function deleteOrphanUploads(
  bucket: R2Bucket,
  userId: string,
  referenced: ReadonlySet<string>,
  now: number,
): Promise<number> {
  const keys = orphanKeys(await listUploads(bucket, userId), referenced, now)

  for (let start = 0; start < keys.length; start += DELETE_BATCH) {
    await bucket.delete(keys.slice(start, start + DELETE_BATCH))
  }

  return keys.length
}
