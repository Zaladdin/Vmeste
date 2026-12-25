/**
 * Invite links to a shared trip: `<site>/#join=<code>`. The code sits after
 * the hash, so browsers never send it to the site's server. The database keeps
 * only its hash; the organizer's device remembers the code to show the link
 * again.
 */
import { returnUrl } from "./auth-actions";
import {
  joinRoom,
  listRooms,
  readRoom,
  RoomClientError,
  type TripRoom,
} from "./room-client";
import { copyTripId } from "./shared-plan";

const CODE = /^[a-f0-9]{32}$/;
const LINK_PARAMETER = "join";
const SENT_CODES_KEY = "vmeste-room-invites";

function normalizeCode(value: string): string | null {
  const code = value.replace(/[\s-]/g, "").toLowerCase();
  return CODE.test(code) ? code : null;
}

/** The join value of an address or its hash; null when there is none. */
export function joinValue(text: string): string | null {
  const hash = text.slice(text.indexOf("#") + 1);
  return new URLSearchParams(hash).get(LINK_PARAMETER);
}

/** The code inside a pasted link, a message with the link, or a bare code. */
export function inviteCodeFrom(text: string): string | null {
  const link = text.match(/[#&]join=([a-f0-9-]+)/i);
  return normalizeCode(link ? link[1] : text);
}

export function inviteLink(code: string): string {
  return `${returnUrl()}#${LINK_PARAMETER}=${code}`;
}

function sentCodes(userId: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(`${SENT_CODES_KEY}:${userId}`) ?? "{}",
    );
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
function saveCodes(userId: string, codes: Record<string, unknown>): void {
  try {
    localStorage.setItem(`${SENT_CODES_KEY}:${userId}`, JSON.stringify(codes));
  } catch {
    // Without storage the link can only be replaced by a new one later.
  }
}

export function rememberInvite(
  userId: string,
  roomId: string,
  code: string,
): void {
  saveCodes(userId, { ...sentCodes(userId), [roomId]: code });
}

/** The code stopped working: replaced, or the room is gone. */
export function forgetInvite(userId: string, roomId: string): void {
  const { [roomId]: _dropped, ...rest } = sentCodes(userId);
  saveCodes(userId, rest);
}

/**
 * The remembered code if the server still accepts it. Another device or a
 * member's removal may have replaced it. Joining a room one is already in
 * changes nothing, so it doubles as the check.
 */
export async function workingInvite(
  userId: string,
  roomId: string,
): Promise<string | null> {
  const saved = sentCodes(userId)[roomId];
  const code = typeof saved === "string" ? normalizeCode(saved) : null;
  if (!code) return null;
  try {
    const room = await joinRoom(userId, code);
    if (room.id === roomId) return code;
  } catch (error) {
    if (
      !(error instanceof RoomClientError) ||
      error.code !== "ROOM_INVALID_CODE"
    )
      throw error;
  }
  forgetInvite(userId, roomId);
  return null;
}

/** Always the same choice, whichever room was touched last. */
function pickRoom(userId: string, rooms: TripRoom[]): TripRoom | null {
  const codes = sentCodes(userId);
  const [first] = [...rooms].sort(
    (a, b) =>
      Number(b.id in codes) - Number(a.id in codes) ||
      b.members.length - a.members.length ||
      a.id.localeCompare(b.id),
  );
  return first ?? null;
}

/**
 * The room to invite people to: one this trip is linked with on this device,
 * the one its synced copy came from, or the account's own room of this trip.
 * Null when the trip is not shared yet.
 */
export async function findTripRoom(
  userId: string,
  tripId: string,
  linkedRooms: string[] = [],
): Promise<TripRoom | null> {
  const rooms = await listRooms(userId);
  const copyIds = await Promise.all(
    rooms.map((room) =>
      room.owner_id === userId ? null : copyTripId(userId, room.id),
    ),
  );
  const known = rooms.filter(
    (room, index) => linkedRooms.includes(room.id) || copyIds[index] === tripId,
  );
  if (known.length)
    return pickRoom(
      userId,
      await Promise.all(known.map((room) => readRoom(userId, room.id))),
    );
  const own = await Promise.allSettled(
    rooms
      .filter((room) => room.owner_id === userId)
      .map((room) => readRoom(userId, room.id)),
  );
  const found = pickRoom(
    userId,
    own.flatMap((result) =>
      result.status === "fulfilled" && result.value.trip.id === tripId
        ? [result.value]
        : [],
    ),
  );
  if (found) return found;
  // An unread room may be the one: saying "not shared" would create a second.
  const failed = own.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  return null;
}
