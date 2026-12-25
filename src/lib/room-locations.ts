/** "Who is where": the last places of a room's members, by their own choice. */
import { z } from "zod";
import { countOf } from "./plural";
import { RoomClientError, roomRpc } from "./room-client";

const timestamp = z.iso.datetime({ offset: true });
const listSchema = z.object({
  now: timestamp,
  members: z
    .array(
      z.object({
        user_id: z.uuid(),
        owner: z.boolean(),
        name: z.string().trim().min(1).max(60).nullable(),
        location: z
          .object({
            lat: z.number().min(-90).max(90),
            lon: z.number().min(-180).max(180),
            accuracy: z.number().int().min(0),
            measured_at: timestamp,
            expires_at: timestamp,
          })
          .nullable(),
      }),
    )
    .min(1)
    .max(50),
});

export interface GeoPoint {
  lat: number;
  lon: number;
}
export interface SharedPlace extends GeoPoint {
  /** Metres. */
  accuracy: number;
  /** This device's clock, ms: the server's and the phone's may differ. */
  measuredAt: number;
  expiresAt: number;
}
export interface PersonPlace {
  userId: string;
  name: string;
  place?: SharedPlace;
}
/** What a device measured. */
export interface MeasuredPlace extends GeoPoint {
  accuracy: number;
  ageSeconds: number;
}

/** Older places are marked: the person has probably moved on. */
export const STALE_PLACE_MS = 15 * 60_000;
/** Worth telling: the person may be a few streets away. */
const ROUGH_ACCURACY_M = 200;

function checkedList(data: unknown): PersonPlace[] {
  const parsed = listSchema.safeParse(data);
  if (!parsed.success) throw new RoomClientError("ROOM_INVALID_RESPONSE");
  const shift = Date.now() - Date.parse(parsed.data.now);
  return parsed.data.members.map((member) => ({
    userId: member.user_id,
    name: member.name ?? (member.owner ? "Организатор" : "Участник"),
    ...(member.location
      ? {
          place: {
            lat: member.location.lat,
            lon: member.location.lon,
            accuracy: member.location.accuracy,
            measuredAt: Date.parse(member.location.measured_at) + shift,
            expiresAt: Date.parse(member.location.expires_at) + shift,
          },
        }
      : {}),
  }));
}
async function call(
  userId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  try {
    return await roomRpc(userId, name, args);
  } catch (error) {
    if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
      throw new RoomClientError("ROOM_LOCATIONS_NOT_READY");
    throw error;
  }
}

export async function listPlaces(
  userId: string,
  roomId: string,
): Promise<PersonPlace[]> {
  return checkedList(
    await call(userId, "list_trip_room_locations", { p_room_id: roomId }),
  );
}
/** `minutes` starts sharing; without it only a sharing that is on moves. */
export async function sendPlace(
  userId: string,
  roomId: string,
  session: string,
  place: MeasuredPlace,
  minutes?: number,
): Promise<PersonPlace[]> {
  return checkedList(
    await call(userId, "share_trip_room_location", {
      p_room_id: roomId,
      p_session: session,
      p_lat: place.lat,
      p_lon: place.lon,
      p_accuracy: place.accuracy,
      p_age_seconds: place.ageSeconds,
      p_minutes: minutes ?? null,
    }),
  );
}
/** `all`: and whichever other device shows this person. */
export async function stopPlace(
  userId: string,
  sessions: string[],
  all = false,
): Promise<void> {
  await call(userId, "stop_trip_room_location", {
    p_sessions: sessions,
    p_all: all,
  });
}

/** Metres in a straight line. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const half =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(half)));
}
export function distanceText(from: SharedPlace, to: SharedPlace): string {
  const metres = distanceMeters(from, to);
  // Closer than the phones can tell.
  if (metres <= Math.max(50, from.accuracy + to.accuracy))
    return "рядом с вами";
  if (metres < 1000) return `${Math.round(metres / 10) * 10} м от вас`;
  const km = metres / 1000;
  return `${km.toLocaleString("ru-RU", { maximumFractionDigits: km < 10 ? 1 : 0 })} км от вас`;
}
export function ageText(measuredAt: number, now: number): string {
  const minutes = Math.floor((now - measuredAt) / 60_000);
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  return `${countOf(Math.floor(minutes / 60), { one: "час", few: "часа", many: "часов" })} назад`;
}
export function accuracyText(accuracy: number): string | undefined {
  if (accuracy < ROUGH_ACCURACY_M) return undefined;
  return accuracy < 1000
    ? `с точностью до ${Math.ceil(accuracy / 100) * 100} м`
    : `с точностью до ${Math.ceil(accuracy / 1000)} км`;
}

/** Points too close to tell apart on the screen share one marker. */
export function groupPoints<T>(
  items: T[],
  position: (item: T) => { x: number; y: number },
  gap: number,
): T[][] {
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const item of items) {
    const { x, y } = position(item);
    const near = groups.find(
      (group) => Math.hypot(group.x - x, group.y - y) < gap,
    );
    if (near) near.items.push(item);
    else groups.push({ x, y, items: [item] });
  }
  return groups.map((group) => group.items);
}
