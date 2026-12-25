/**
 * Keeps shared plans current without anybody pressing a button: the
 * organizer's edits go to the room, and the room's plan comes to friends'
 * copies. One round looks at every room of the account.
 */
import type { Trip } from "./model";
import { planChanges } from "./plan-changes";
import { followPlan, mergePlan } from "./plan-merge";
import {
  listRooms,
  publishRoom,
  readRoom,
  RoomClientError,
  samePlan,
  type RoomSummary,
  type TripRoom,
} from "./room-client";
import {
  copyTripId,
  expectPublished,
  forgetRefused,
  planPublished,
  publishedFromHere,
  rememberPublished,
  sharedPlan,
} from "./shared-plan";
import type { AccountStorage } from "./storage";

/** Why a trip and its shared plan stay different until the person decides. */
export type PlanProblem =
  /** Friend: unknown whether the copy is older or was edited. */
  | { kind: "differs"; room: TripRoom }
  /** Organizer: the shared plan came from another device. */
  | { kind: "elsewhere"; room: TripRoom }
  /** The new plan could not be published or merged. */
  | { kind: "failed"; room: TripRoom; message: string };

interface RoomMemo {
  room: TripRoom;
  /** Trip version this room was compared with; absent while unfinished. */
  checked?: { tripId: string; revision: number };
  problem?: PlanProblem;
}
/** Kept between rounds: an unchanged room is not read again. */
export type RoomMemos = Map<string, RoomMemo>;

export interface PlanUpdateDeps {
  userId: string;
  storage: Pick<
    AccountStorage,
    "loadTrips" | "getRoomCopy" | "setRoomCopy" | "getSeenPlan" | "setSeenPlan"
  >;
  memos: RoomMemos;
  /** False while a form is open, or sync may still bring a newer copy. */
  canApply: () => boolean;
  /** Store an updated copy if the trip still has the `expected` revision. */
  apply: (trip: Trip, expected: number) => Promise<Trip>;
}
export interface PlanUpdateResult {
  /** Friend's trips that received the organizer's changes. */
  updated: Trip[];
  /** By trip id. */
  problems: Record<string, PlanProblem>;
  /** A copy waits until it may be changed. */
  waiting: boolean;
}

const planRefused = (error: unknown) =>
  error instanceof RoomClientError &&
  (error.code === "ROOM_INVALID_TRIP" ||
    error.code === "ROOM_PRICES_NOT_READY");

async function publish(
  userId: string,
  trip: Trip,
  room: TripRoom,
): Promise<TripRoom> {
  const plan = sharedPlan(trip, room);
  await expectPublished(userId, room.id, plan);
  let published: TripRoom;
  try {
    published = await publishRoom(userId, room.id, plan, room.revision);
  } catch (error) {
    // Refused plans must not push out the memory of the one that is there.
    if (planRefused(error)) await forgetRefused(userId, room.id, plan);
    throw error;
  }
  await rememberPublished(userId, published);
  return published;
}

/**
 * Publish this trip if the room's plan is the one this device published or
 * received last. "elsewhere": the room may hold something newer, not touched.
 */
export async function shareLatest(
  userId: string,
  trip: Trip,
  room: TripRoom,
): Promise<{ room: TripRoom; state: "current" | "elsewhere" }> {
  if (planPublished(trip, room)) {
    await rememberPublished(userId, room);
    return { room, state: "current" };
  }
  if (!(await publishedFromHere(userId, room)))
    return { room, state: "elsewhere" };
  return { room: await publish(userId, trip, room), state: "current" };
}

/** The organizer asked to replace the plan they see in `seen`. */
export async function replaceShared(
  userId: string,
  trip: Trip,
  seen: TripRoom,
): Promise<TripRoom> {
  // Someone joining also changes the room's version: publish on the latest.
  const latest = await readRoom(userId, seen.id);
  if (planPublished(trip, latest)) {
    await rememberPublished(userId, latest);
    return latest;
  }
  if (
    !samePlan(latest.trip, seen.trip) &&
    !(await publishedFromHere(userId, latest))
  )
    throw new PlanChangedError(latest);
  return publish(userId, trip, latest);
}
export class PlanChangedError extends Error {
  constructor(public readonly room: TripRoom) {
    super(
      "Общий план уже обновили с другого устройства. Проверьте, что у вас последняя версия, и повторите.",
    );
    this.name = "PlanChangedError";
  }
}

type Outcome = Pick<RoomMemo, "room" | "problem"> & {
  trip: Trip;
  updated?: boolean;
  /** Could not be finished now. */
  pending?: boolean;
  /** Nothing changed since the previous round. */
  known?: boolean;
};

async function publishOwn(
  userId: string,
  trip: Trip,
  room: TripRoom,
): Promise<Outcome> {
  const attempt = async (current: TripRoom): Promise<Outcome> => {
    const { room: latest, state } = await shareLatest(userId, trip, current);
    return state === "current"
      ? { trip, room: latest }
      : { trip, room: latest, problem: { kind: "elsewhere", room: latest } };
  };
  try {
    return await attempt(room);
  } catch (error) {
    if (!(error instanceof RoomClientError)) throw error;
    // Someone joined or renamed themselves meanwhile: once more on the latest.
    if (error.code === "ROOM_CONFLICT")
      return attempt(await readRoom(userId, room.id));
    if (planRefused(error))
      return {
        trip,
        room,
        problem: { kind: "failed", room, message: error.message },
      };
    throw error;
  }
}

async function updateCopy(
  { storage, canApply, apply }: PlanUpdateDeps,
  trip: Trip,
  room: TripRoom,
): Promise<Outcome> {
  const theirs = room.trip;
  const known = trip.followed?.roomId === room.id ? trip.followed : undefined;
  // Saved before copies remembered the organizer's plan.
  if (!known && !samePlan({ ...trip, id: theirs.id }, theirs))
    return { trip, room, problem: { kind: "differs", room } };
  if (
    known &&
    (samePlan(known.plan, theirs) || known.revision > room.revision)
  ) {
    if (!(await storage.getSeenPlan(room.id)))
      await storage.setSeenPlan(room.id, known.plan);
    return { trip, room };
  }
  const base = known?.plan ?? theirs;
  let merged: Trip;
  try {
    merged = followPlan(mergePlan(base, trip, theirs), room);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { trip, room, problem: { kind: "failed", room, message } };
  }
  if (!canApply()) return { trip, room, pending: true };
  // Before the copy: otherwise a crash in between would hide the news.
  if (!(await storage.getSeenPlan(room.id)))
    await storage.setSeenPlan(room.id, base);
  const saved = await apply(merged, trip.revision ?? 0);
  return { trip: saved, room, updated: planChanges(base, theirs).length > 0 };
}

async function checkRoom(
  deps: PlanUpdateDeps,
  summary: RoomSummary,
  trips: Trip[],
): Promise<Outcome | null> {
  const { userId, storage, memos } = deps;
  const byId = (id?: string) => trips.find((item) => item.id === id);
  const own = summary.owner_id === userId;
  const linked = byId(await storage.getRoomCopy(summary.id));
  // A copy that sync brought here is known by its first id or by its plan.
  let trip =
    linked ??
    (own
      ? undefined
      : (byId(await copyTripId(userId, summary.id)) ??
        trips.find((item) => item.followed?.roomId === summary.id)));
  // A friend without a copy has nothing to update: the plan stays in the room.
  if (!trip && !own) return null;
  let memo = memos.get(summary.id);
  if (memo?.room.revision !== summary.revision) {
    memo = {
      room: await readRoom(userId, summary.id),
      problem: memo?.problem,
    };
    memos.set(summary.id, memo);
  }
  const { room, checked, problem } = memo;
  trip ??= byId(room.trip.id);
  if (!trip) return null;
  if (checked?.tripId === trip.id && checked.revision === (trip.revision ?? 0))
    return { trip, room, problem, known: true };
  // Shared expenses find their room by this link, the organizer's too.
  if (!linked) await storage.setRoomCopy(room.id, trip.id);
  return own ? publishOwn(userId, trip, room) : updateCopy(deps, trip, room);
}

/** Throws only when the list of rooms itself is unavailable. */
export async function updateSharedPlans(
  deps: PlanUpdateDeps,
): Promise<PlanUpdateResult> {
  const { userId, storage, memos } = deps;
  const rooms = await listRooms(userId);
  const updated: Trip[] = [];
  const problems: Record<string, PlanProblem> = {};
  let waiting = false;
  for (const summary of rooms) {
    const shown = memos.get(summary.id)?.problem?.kind;
    try {
      // Read anew for each room: an earlier one may have changed the trip.
      const result = await checkRoom(deps, summary, await storage.loadTrips());
      if (!result) continue;
      const { trip, room, problem } = result;
      if (result.pending) {
        waiting = true;
        continue;
      }
      memos.set(room.id, {
        room,
        checked: { tripId: trip.id, revision: trip.revision ?? 0 },
        ...(problem ? { problem } : {}),
      });
      if (result.updated) updated.push(trip);
      // The other device's trip may still be on its way: ask only if it stays.
      if (
        problem &&
        (result.known || shown === problem.kind || problem.kind === "failed")
      )
        problems[trip.id] = problem;
    } catch {
      // One unreachable room or a save in progress must not stop the others:
      // the next round looks at this one again.
    }
  }
  return { updated, problems, waiting };
}
