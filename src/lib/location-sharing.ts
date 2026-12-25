/** Showing this device's place to a room: started, kept fresh and stopped. */
import { z } from "zod";
import { RoomClientError, type RoomErrorCode } from "./room-client";
import {
  listPlaces,
  sendPlace,
  stopPlace,
  type MeasuredPlace,
  type PersonPlace,
} from "./room-locations";

const sessionSchema = z
  .object({
    roomId: z.uuid(),
    tripId: z.string().min(1).max(100),
    tripTitle: z.string().max(200),
    session: z.uuid(),
    /** What a start replaces: it may still be on if the answer got lost. */
    previous: z.uuid().optional(),
    /** This device's clock, ms. */
    expiresAt: z.number(),
    /**
     * "starting": sent, the answer has not come. "stopping": switched off here,
     * the server does not know yet; nothing is sent any more.
     */
    phase: z.enum(["starting", "on", "stopping"]),
    startedAt: z.number(),
  })
  .strict();
export type SharingSession = z.infer<typeof sessionSchema>;

export type PlaceProblem = "denied" | "unavailable" | "unsupported";
const PLACE_PROBLEMS: Record<PlaceProblem, string> = {
  denied:
    "Доступ к геолокации закрыт. Разрешите его этому сайту в настройках браузера и повторите.",
  unavailable:
    "Телефон не смог определить место. Включите геолокацию или выйдите на открытое место.",
  unsupported: "Этот браузер не умеет определять место.",
};
export class PlaceError extends Error {
  constructor(public readonly problem: PlaceProblem) {
    super(PLACE_PROBLEMS[problem]);
    this.name = "PlaceError";
  }
}

/** A phone measures again after this; the server gives up on older places. */
const PLACE_MAX_AGE_MS = 30_000;
const PLACE_TIMEOUT_MS = 20_000;
/** The answer to a start is not coming any more: the page was closed. */
const START_TIMEOUT_MS = 90_000;

export async function measurePlace(): Promise<MeasuredPlace> {
  if (!("geolocation" in navigator)) throw new PlaceError("unsupported");
  const position = await new Promise<GeolocationPosition>((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) =>
        reject(new PlaceError(error.code === 1 ? "denied" : "unavailable")),
      {
        enableHighAccuracy: true,
        maximumAge: PLACE_MAX_AGE_MS,
        timeout: PLACE_TIMEOUT_MS,
      },
    ),
  );
  const age = Math.round((Date.now() - position.timestamp) / 1000);
  return {
    // About a metre: more digits would only pretend to be exact.
    lat: Number(position.coords.latitude.toFixed(5)),
    lon: Number(position.coords.longitude.toFixed(5)),
    accuracy: position.coords.accuracy,
    // Some browsers report a time from another epoch.
    ageSeconds: Math.min(Math.max(age, 0), PLACE_MAX_AGE_MS / 1000),
  };
}

const storageKey = (userId: string) => `vmeste-location:${userId}`;
/** What this browser refused to store: it lives as long as the page. */
const unsaved = new Map<string, SharingSession | undefined>();
export function readSession(userId: string): SharingSession | undefined {
  if (unsaved.has(userId)) return unsaved.get(userId);
  try {
    const parsed = sessionSchema.safeParse(
      JSON.parse(localStorage.getItem(storageKey(userId)) ?? "null"),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
function writeSession(userId: string, session?: SharingSession): void {
  try {
    if (session)
      localStorage.setItem(storageKey(userId), JSON.stringify(session));
    else localStorage.removeItem(storageKey(userId));
    unsaved.delete(userId);
  } catch {
    unsaved.set(userId, session);
  }
}

export interface SharingState {
  session?: SharingSession;
  /** Being switched on right now. */
  starting: boolean;
  error: string;
  /** The browser would ask for permission: only after a tap. */
  needsTap: boolean;
}

/** Refusals after which the sharing is certainly not on in this room. */
const REFUSED: RoomErrorCode[] = [
  "ROOM_LOCATIONS_NOT_READY",
  "ROOM_NOT_FOUND",
  "ROOM_INVALID_LOCATION",
];
const CLOSED: RoomErrorCode[] = ["ROOM_LOCATION_ENDED", "ROOM_NOT_FOUND"];
const isCode = (error: unknown, codes: RoomErrorCode[]) =>
  error instanceof RoomClientError && codes.includes(error.code);
const text = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось показать место.";
const sessionIds = (session: SharingSession): string[] =>
  session.previous ? [session.session, session.previous] : [session.session];
const same = (a?: SharingSession, b?: SharingSession): boolean =>
  a?.session === b?.session && a?.phase === b?.phase;

/**
 * "Off" always wins: it interrupts a measurement, every step of a start checks
 * for it, also when it came from another tab, and it is repeated until the
 * server confirms. The server refuses a start that arrives after its stop.
 */
export function createLocationSharing({
  userId,
  measure = measurePlace,
  onPlaces,
}: {
  userId: string;
  measure?: () => Promise<MeasuredPlace>;
  /** Fresh places of the room, received together with an update. */
  onPlaces?: (roomId: string, places: PersonPlace[]) => void;
}) {
  let state: SharingState = {
    session: readSession(userId),
    starting: false,
    error: "",
    needsTap: false,
  };
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  let closed = false;
  let allowed = false;
  let measuring = false;
  let cancelled = 0;
  let interrupt: () => void = () => undefined;

  function patch(next: Partial<SharingState>) {
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  }
  function keep(session?: SharingSession) {
    writeSession(userId, session);
    patch({ session });
  }
  /** What is saved now: another tab or a sign-out may have changed it. */
  function current(): SharingSession | undefined {
    const session = readSession(userId);
    if (JSON.stringify(session) !== JSON.stringify(state.session))
      patch({ session });
    return state.session;
  }
  /** One request at a time: a stop is sent after the update before it. */
  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = chain.then(task);
    chain = result.catch(() => undefined);
    return result;
  }
  /** Undefined when switched off meanwhile: that must not wait for GPS. */
  async function place(): Promise<MeasuredPlace | undefined> {
    const interrupted = new Promise<undefined>((resolve) => {
      interrupt = () => resolve(undefined);
    });
    const measured = await Promise.race([measure(), interrupted]);
    if (measured) allowed = true;
    return measured;
  }
  async function sendStop(session: SharingSession, all = false) {
    try {
      await stopPlace(userId, sessionIds(session), all);
    } catch (error) {
      if (!isCode(error, ["ROOM_LOCATIONS_NOT_READY"])) throw error;
    }
    if (current()?.session === session.session) keep(undefined);
  }
  const ownPlace = (places: PersonPlace[]) =>
    places.find((person) => person.userId === userId)?.place;

  function expire() {
    const session = current();
    if (session && Date.now() >= session.expiresAt) keep(undefined);
  }
  /** Without a tap nothing is measured, but the end must still be noticed. */
  async function waitForTap(session: SharingSession) {
    patch({ needsTap: true });
    try {
      const places = await listPlaces(userId, session.roomId);
      if (!same(current(), session)) return;
      if (!ownPlace(places)) keep(undefined);
      onPlaces?.(session.roomId, places);
    } catch (error) {
      if (isCode(error, CLOSED) && same(current(), session)) keep(undefined);
    }
  }
  async function update(session: SharingSession) {
    measuring = true;
    try {
      const measured = await place();
      if (!measured) return;
      await inTurn(async () => {
        if (closed || !same(current(), session)) return;
        const places = await sendPlace(
          userId,
          session.roomId,
          session.session,
          measured,
        );
        if (!same(current(), session)) return;
        patch({ error: "", needsTap: false });
        onPlaces?.(session.roomId, places);
      });
    } catch (error) {
      if (!same(current(), session)) return;
      if (isCode(error, CLOSED)) keep(undefined);
      patch({ error: text(error) });
    } finally {
      measuring = false;
    }
  }
  /** Move the shown place, or finish a stop that did not get through. */
  async function round(tapped: boolean) {
    expire();
    const session = state.session;
    if (closed || !session) return;
    // Another tab is switching it on right now.
    if (
      session.phase === "starting" &&
      Date.now() - session.startedAt < START_TIMEOUT_MS
    )
      return;
    if (session.phase !== "on")
      await inTurn(() => sendStop(session)).catch(() => undefined);
    else if (!tapped && !allowed) await waitForTap(session);
    else if (!measuring && !state.starting) await update(session);
  }

  async function sendStart(
    room: { roomId: string; tripId: string; tripTitle: string },
    minutes: number,
    measured: MeasuredPlace,
    before?: SharingSession,
  ) {
    if (closed || !same(current(), before)) return;
    const session: SharingSession = {
      ...room,
      tripTitle: room.tripTitle.slice(0, 200),
      session: crypto.randomUUID(),
      ...(before ? { previous: before.session } : {}),
      // A stop is repeated for as long as the replaced one could be seen.
      expiresAt: Math.max(
        Date.now() + START_TIMEOUT_MS + minutes * 60_000,
        before?.expiresAt ?? 0,
      ),
      phase: "starting",
      startedAt: Date.now(),
    };
    keep(session);
    let places: PersonPlace[];
    try {
      places = await sendPlace(
        userId,
        room.roomId,
        session.session,
        measured,
        minutes,
      );
    } catch (error) {
      const wanted = same(current(), session);
      if (wanted && isCode(error, REFUSED)) keep(before);
      else {
        // An answer that got lost: the friends may see the place already.
        if (wanted) keep({ ...session, phase: "stopping" });
        await sendStop(session).catch(() => undefined);
      }
      if (wanted) throw error;
      return;
    }
    if (!same(current(), session)) {
      await sendStop(session).catch(() => undefined);
      return;
    }
    const { previous: _replaced, ...on } = session;
    keep({
      ...on,
      expiresAt: ownPlace(places)?.expiresAt ?? Date.now() + minutes * 60_000,
      phase: "on",
    });
    patch({ needsTap: false });
    onPlaces?.(room.roomId, places);
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The browser has already agreed: updates may go on by themselves. */
    allow() {
      allowed = true;
      patch({ needsTap: false });
    },
    /** Another tab of this browser started or stopped. */
    reload: () => void current(),
    /** Signing out: also a start that is still looking for the place. */
    cancel() {
      cancelled++;
      interrupt();
      current();
    },
    /** The time is up; works without the network. */
    expire,
    async start(
      room: { roomId: string; tripId: string; tripTitle: string },
      minutes: number,
    ): Promise<void> {
      const before = current();
      if (state.starting || (before && before.phase !== "on")) return;
      const wanted = cancelled;
      patch({ starting: true, error: "" });
      try {
        const measured = await place();
        if (measured)
          await inTurn(async () => {
            if (cancelled === wanted)
              await sendStart(room, minutes, measured, before);
          });
      } catch (error) {
        patch({ error: text(error) });
      } finally {
        patch({ starting: false });
      }
    },
    /** `tapped`: asked by the person, so the browser may ask for permission. */
    refresh: (tapped = false): Promise<void> => round(tapped),
    /**
     * Off here at once, on the person's other devices too; repeated later if
     * the server cannot be reached.
     */
    stop(): Promise<void> {
      interrupt();
      const session = current();
      if (session) keep({ ...session, phase: "stopping" });
      patch({ error: "", needsTap: false });
      return inTurn(async () => {
        try {
          if (session) await sendStop(session, true);
          else await stopPlace(userId, [], true);
        } catch (error) {
          if (!session) patch({ error: text(error) });
        }
      });
    },
    close() {
      closed = true;
      interrupt();
      listeners.clear();
    },
  };
}
export type LocationSharing = ReturnType<typeof createLocationSharing>;

/** Tells the page's own sharing that the person signs out. */
export const SHARING_EVENT = "vmeste-location";

/** Signing out: friends must not go on seeing a person who has left. */
export async function endSharing(userId: string): Promise<void> {
  const session = readSession(userId);
  if (session) writeSession(userId, { ...session, phase: "stopping" });
  globalThis.dispatchEvent?.(new Event(SHARING_EVENT));
  if (!session) return;
  await stopPlace(userId, sessionIds(session));
  if (readSession(userId)?.session === session.session) writeSession(userId);
}
