import { type StoredObject, orphanKeys, SWEPT_FOLDERS } from "@vex/core/attachments/sweep"

/** Deleting a user's unreferenced uploads and pages from R2. Effectful. */

/** R2 deletes at most this many keys per call. */
const DELETE_BATCH = 1000

/** Every object in one of the user's swept folders, listing page by listing page. */
async function listFolder(
  bucket: R2Bucket,
  userId: string,
  folder: (typeof SWEPT_FOLDERS)[number],
): Promise<StoredObject[]> {
  const objects: StoredObject[] = []
  let cursor: string | undefined

  do {
    const options: R2ListOptions = { prefix: `u/${userId}/${folder}/` }

    if (cursor) options.cursor = cursor

    const page = await bucket.list(options)

    objects.push(
      ...page.objects.map((object) => ({ key: object.key, uploaded: object.uploaded.getTime() })),
    )
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return objects
}

/** Every upload, shared file and published page of the user. */
async function listUploads(bucket: R2Bucket, userId: string): Promise<StoredObject[]> {
  const folders = await Promise.all(
    SWEPT_FOLDERS.map((folder) => listFolder(bucket, userId, folder)),
  )

  return folders.flat()
}

/**
 * Deletes the user's uploads (and their cached conversions) and published pages that are older
 * than a day and that no chat or room in `referenced` names. Returns how many objects went.
 */
export async function deleteOrphanUploads(
  bucket: R2Bucket,
  userId: string,
  referenced: ReadonlySet<string>,
  now: number,
): Promise<number> {
  const keys = await orphanUploadKeys(bucket, userId, referenced, now)

  for (let start = 0; start < keys.length; start += DELETE_BATCH) {
    await bucket.delete(keys.slice(start, start + DELETE_BATCH))
  }

  return keys.length
}

/** Lists deletion candidates without deleting them, so the caller can fence admissions first. */
export async function orphanUploadKeys(
  bucket: R2Bucket,
  userId: string,
  referenced: ReadonlySet<string>,
  now: number,
): Promise<string[]> {
  return orphanKeys(await listUploads(bucket, userId), referenced, now)
}
