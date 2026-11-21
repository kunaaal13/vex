import type { CreateRoomInput, RoomIdInput, UpdateRoomInput } from "@vex/core/rooms/schema"
import { type Room } from "@vex/core/rooms/schema"
import { NEXT_ROOM_ID, RoomRow } from "@vex/server/database/user-hub"
import type { Agent } from "agents"

/** Capabilities used by the rooms workflows; SQL and storage must share the hub database. */
export interface UserHubRoomsDependencies {
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  /** Wipes the room's RoomAgent and its log. */
  destroyRoom: (roomId: number) => Promise<void>
}

/** Owns the user hub’s rooms workflows without depending on its transport facade. */
export class UserHubRooms {
  constructor(private readonly dependencies: UserHubRoomsDependencies) {}

  /** Every room, oldest first, with its members in their order; one read for all memberships. */
  listRooms(): Room[] {
    const rows = RoomRow.array().parse(
      this.dependencies.sql`SELECT * FROM rooms ORDER BY created_at`,
    )
    const members = new Map<number, number[]>()

    for (const member of this.dependencies.sql<{ room_id: number; bot_id: number }>`
      SELECT room_id, bot_id FROM room_members ORDER BY room_id, position`) {
      const botIds = members.get(member.room_id) ?? []

      botIds.push(member.bot_id)
      members.set(member.room_id, botIds)
    }

    return rows.map((row) => toRoom(row, members.get(row.id) ?? []))
  }

  createRoom(input: CreateRoomInput): Room {
    const { name, botIds } = input
    const { storage } = this.dependencies

    return storage.transactionSync(() => {
      const [row] = RoomRow.array().parse(
        storage.sql
          .exec(
            `INSERT INTO rooms (id, name, created_at) VALUES (${NEXT_ROOM_ID}, ?, ?) RETURNING *`,
            name,
            Date.now(),
          )
          .toArray(),
      )

      if (!row) throw new Error("Room insert returned no row")

      this.setMembers(row.id, botIds)

      return toRoom(row, this.memberIds(row.id))
    })
  }

  updateRoom(input: UpdateRoomInput): Room {
    const { roomId, name, botIds } = input

    return this.dependencies.storage.transactionSync(() => {
      if (!this.getRoom(roomId)) throw new Error("No such room")

      if (name) this.dependencies.sql`UPDATE rooms SET name = ${name} WHERE id = ${roomId}`

      if (botIds) this.setMembers(roomId, botIds)

      const room = this.getRoom(roomId)

      if (!room) throw new Error("No such room")

      return room
    })
  }

  /** Deletes the room and its log. The members' "Room · …" chats stay with each bot. */
  async deleteRoom(input: RoomIdInput): Promise<void> {
    const { roomId } = input

    await this.dependencies.destroyRoom(roomId)

    this.dependencies.sql`DELETE FROM room_members WHERE room_id = ${roomId}`
    this.dependencies.sql`DELETE FROM rooms WHERE id = ${roomId}`
  }

  /**
   * Whether this user has the room, over DO RPC. The Worker asks before reaching a RoomAgent by
   * name, so an unknown or deleted room id never wakes an empty object that writes storage.
   */
  hasRoom(input: number): boolean {
    const roomId = input

    return (
      this.dependencies.sql<{ id: number }>`SELECT id FROM rooms WHERE id = ${roomId}`.length > 0
    )
  }

  /** For the room's RoomAgent over DO RPC. */
  getRoom(roomId: number): Room | null {
    const [row] = RoomRow.array().parse(
      this.dependencies.sql`SELECT * FROM rooms WHERE id = ${roomId}`,
    )

    return row ? toRoom(row, this.memberIds(row.id)) : null
  }

  /** Replaces a room's members, in the given order; ids that are not this user's bots are dropped. */
  private setMembers(roomId: number, botIds: readonly number[]): void {
    const owned = new Set(
      this.dependencies.sql<{ id: number }>`SELECT id FROM bots WHERE kind = 'bot'`.map(
        (row) => row.id,
      ),
    )

    this.dependencies.sql`DELETE FROM room_members WHERE room_id = ${roomId}`

    for (const [position, botId] of [...new Set(botIds)].entries()) {
      if (owned.has(botId)) {
        this.dependencies.sql`INSERT INTO room_members (room_id, bot_id, position)
          VALUES (${roomId}, ${botId}, ${position})`
      }
    }
  }

  /** One room's members, in their order. */
  private memberIds(roomId: number): number[] {
    return this.dependencies.sql<{ bot_id: number }>`
      SELECT bot_id FROM room_members WHERE room_id = ${roomId} ORDER BY position`.map(
      (member) => member.bot_id,
    )
  }
}

/** A `rooms` row and its members → the wire shape. */
function toRoom(row: RoomRow, botIds: number[]): Room {
  return { id: row.id, name: row.name, botIds, createdAt: row.created_at }
}
