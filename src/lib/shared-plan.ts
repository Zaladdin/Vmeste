/**
 * How a personal trip relates to the plan published in its room: what is
 * published, which local trip holds it, and which side is newer.
 */
import { canonicalJson } from "./canonical";
import type { Trip } from "./model";
import { isSelfName } from "./my-events";
import { samePlan, type TripRoom } from "./room-client";

/** Friends must not see the organizer as "Вы": to them "Вы" is themselves. */
export const ORGANIZER_NAME = "Организатор";
const PUBLISHED_KEY = "vmeste-room-published";
/** The last confirmed plan and those sent without an answer since. */
const MAX_PRINTS = 5;

/** The trip as friends see it; a restored trip keeps its room's plan id. */
export function sharedPlan(trip: Trip, room?: Pick<TripRoom, "trip">): Trip {
  const self = trip.members.find((member) => isSelfName(member.name));
  return {
    ...trip,
    id: room?.trip.id ?? trip.id,
    members: trip.members.map((member) =>
      member === self ? { ...member, name: ORGANIZER_NAME } : member,
    ),
  };
}

export function planPublished(trip: Trip, room: TripRoom): boolean {
  return samePlan(sharedPlan(trip, room), room.trip);
}

async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
}
const hex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * Id of this account's first copy of a room's plan. It is the same on every
 * device, so a copy that arrived by sync is recognised, not saved twice.
 */
export async function copyTripId(
  userId: string,
  roomId: string,
): Promise<string> {
  const text = hex(await digest(`vmeste-room-copy:${userId}:${roomId}`));
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    `8${text.slice(13, 16)}`,
    `a${text.slice(17, 20)}`,
    text.slice(20, 32),
  ].join("-");
}

async function planPrint(plan: Trip): Promise<string> {
  const {
    id: _id,
    revision: _revision,
    expenses: _expenses,
    followed: _followed,
    ...rest
  } = plan;
  return hex(await digest(canonicalJson(rest)));
}
function publishedPrints(userId: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(`${PUBLISHED_KEY}:${userId}`) ?? "{}",
    );
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function savePrints(userId: string, roomId: string, prints: string[]): void {
  try {
    localStorage.setItem(
      `${PUBLISHED_KEY}:${userId}`,
      JSON.stringify({ ...publishedPrints(userId), [roomId]: prints }),
    );
  } catch {
    // Without it the next update only asks for a confirmation.
  }
}
function roomPrints(userId: string, roomId: string): string[] {
  const saved = publishedPrints(userId)[roomId];
  return [saved].flat().filter((print) => typeof print === "string");
}

/** This device's trip and the room's plan are the same now. */
export async function rememberPublished(
  userId: string,
  room: Pick<TripRoom, "id" | "trip">,
): Promise<void> {
  savePrints(userId, room.id, [await planPrint(room.trip)]);
}

/**
 * This plan is about to be sent. If the answer gets lost, the plan found in
 * the room later is still known to come from this device.
 */
export async function expectPublished(
  userId: string,
  roomId: string,
  plan: Trip,
): Promise<void> {
  const print = await planPrint(plan);
  const known = roomPrints(userId, roomId).filter((item) => item !== print);
  savePrints(userId, roomId, [...known, print].slice(-MAX_PRINTS));
}

/** The server refused this plan for certain: it can never be in the room. */
export async function forgetRefused(
  userId: string,
  roomId: string,
  plan: Trip,
): Promise<void> {
  const print = await planPrint(plan);
  savePrints(
    userId,
    roomId,
    roomPrints(userId, roomId).filter((item) => item !== print),
  );
}

/** False when the room's plan may be newer than the trip on this device. */
export async function publishedFromHere(
  userId: string,
  room: TripRoom,
): Promise<boolean> {
  return roomPrints(userId, room.id).includes(await planPrint(room.trip));
}
