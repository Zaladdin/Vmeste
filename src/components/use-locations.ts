"use client";
import { useCallback, useEffect, useState } from "react";
import {
  createLocationSharing,
  SHARING_EVENT,
  type LocationSharing,
  type SharingState,
} from "@/lib/location-sharing";
import { onDialogsClosed } from "@/lib/open-dialogs";
import { RoomClientError, roomAccessLost } from "@/lib/room-client";
import { listPlaces, type PersonPlace } from "@/lib/room-locations";
import type { AccountStorage } from "@/lib/storage";

/** How often this device's place is measured and sent while the app is open. */
const SEND_MS = 60_000;
/** While "who is where" is on screen. */
const LOOK_MS = 20_000;

const OFF: SharingState = { starting: false, error: "", needsTap: false };
interface RoomPlaces {
  roomId: string;
  places: PersonPlace[];
}

/** Whether the browser measures without asking the person. */
async function permitted(): Promise<boolean> {
  try {
    const { state } = await navigator.permissions.query({
      name: "geolocation",
    });
    return state === "granted";
  } catch {
    return false;
  }
}

/** This device's own sharing. It goes on whichever trip or tab is open. */
function useSharing(
  userId: string | undefined,
  onPlaces: (roomId: string, places: PersonPlace[]) => void,
) {
  const [sharing, setSharing] = useState<LocationSharing>();
  const [state, setState] = useState<SharingState>(OFF);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const current = createLocationSharing({ userId, onPlaces });
    const unsubscribe = current.subscribe(() => setState(current.get()));
    setSharing(current);
    setState(current.get());
    const round = () => {
      current.expire();
      if (document.visibilityState === "visible" && navigator.onLine)
        void current.refresh();
    };
    void permitted().then((granted) => {
      if (!alive) return;
      if (granted) current.allow();
      round();
    });
    const timer = setInterval(round, SEND_MS);
    const stored = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith("vmeste-location:"))
        current.reload();
    };
    document.addEventListener("visibilitychange", round);
    window.addEventListener("online", round);
    window.addEventListener("storage", stored);
    window.addEventListener(SHARING_EVENT, current.cancel);
    return () => {
      alive = false;
      clearInterval(timer);
      unsubscribe();
      current.close();
      document.removeEventListener("visibilitychange", round);
      window.removeEventListener("online", round);
      window.removeEventListener("storage", stored);
      window.removeEventListener(SHARING_EVENT, current.cancel);
      setSharing(undefined);
      setState(OFF);
    };
  }, [userId, onPlaces]);
  const expiresAt = state.session?.expiresAt;
  useEffect(() => {
    if (!sharing || !expiresAt) return;
    const timer = setTimeout(
      sharing.expire,
      Math.max(0, expiresAt - Date.now()) + 50,
    );
    return () => clearTimeout(timer);
  }, [sharing, expiresAt]);
  return { sharing, state };
}

export type PlacesStatus =
  /** The trip has not been shared with anybody. */
  "none" | "checking" | "ready" | "offline" | "not-ready";

const failureStatus = (error: unknown): PlacesStatus =>
  error instanceof RoomClientError && error.code === "ROOM_LOCATIONS_NOT_READY"
    ? "not-ready"
    : "offline";

/** The room with more people, the same one on every device. */
const busiest = (rooms: RoomPlaces[]): RoomPlaces | undefined =>
  [...rooms].sort(
    (a, b) =>
      b.places.length - a.places.length || a.roomId.localeCompare(b.roomId),
  )[0];

/** Who of the trip is where, and this device's own place in it. */
export function useLocations({
  userId,
  tripId,
  storage,
  active,
}: {
  userId: string | undefined;
  tripId: string | undefined;
  storage: Pick<AccountStorage, "getTripRooms">;
  /** "Who is where" is on screen. */
  active: boolean;
}) {
  const { getTripRooms } = storage;
  const [seen, setSeen] = useState<
    { tripId: string; status: PlacesStatus } & Partial<RoomPlaces>
  >();
  const [attempt, setAttempt] = useState(0);
  /** An update of the own place brings the others' along. */
  const receive = useCallback(
    (roomId: string, places: PersonPlace[]) =>
      setSeen((shown) =>
        shown?.roomId === roomId
          ? { ...shown, places, status: "ready" }
          : shown,
      ),
    [],
  );
  const { sharing, state } = useSharing(userId, receive);
  // Off now: the list on screen is older. Another device's place comes back
  // with the next one.
  const session = state.session?.session;
  useEffect(() => {
    if (!session) return;
    return () => {
      setSeen(
        (shown) =>
          shown && {
            ...shown,
            places: shown.places?.map((person) =>
              person.userId === userId
                ? { ...person, place: undefined }
                : person,
            ),
          },
      );
      setAttempt((value) => value + 1);
    };
  }, [session, userId]);

  useEffect(() => {
    if (!active || !tripId || !userId) return;
    let alive = true;
    let running = false;
    async function look(user: string, trip: string) {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        const answers = await Promise.all(
          (await getTripRooms(trip)).map((roomId) =>
            listPlaces(user, roomId).then(
              (places) => ({ roomId, places }),
              (failure: unknown) => ({ failure }),
            ),
          ),
        );
        if (!alive) return;
        const room = busiest(
          answers.filter((answer) => "places" in answer) as RoomPlaces[],
        );
        // Left or deleted rooms are not a failure.
        const failed = answers.find(
          (answer) => "failure" in answer && !roomAccessLost(answer.failure),
        );
        if (room) setSeen({ tripId: trip, status: "ready", ...room });
        else if (failed && "failure" in failed)
          setSeen((shown) => ({
            ...(shown?.tripId === trip ? shown : {}),
            tripId: trip,
            status: failureStatus(failed.failure),
          }));
        else setSeen({ tripId: trip, status: "none" });
      } catch {
        if (alive)
          setSeen((shown) => ({
            ...(shown?.tripId === trip ? shown : {}),
            tripId: trip,
            status: "offline",
          }));
      } finally {
        running = false;
      }
    }
    const run = () => void look(userId, tripId);
    run();
    const timer = setInterval(run, LOOK_MS);
    const unsubscribe = onDialogsClosed(run);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("online", run);
    return () => {
      alive = false;
      clearInterval(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("online", run);
    };
  }, [active, tripId, userId, getTripRooms, attempt]);

  const current = seen && seen.tripId === tripId ? seen : undefined;
  const { roomId } = current ?? {};
  const look = () => setAttempt((value) => value + 1);
  return {
    status: current?.status ?? (userId ? "checking" : "offline"),
    places: current?.places ?? [],
    canShare: Boolean(sharing && roomId),
    /** This device's sharing, maybe in another trip. */
    session: state.session,
    /** Also after a reload that has cut a start off. */
    starting: state.starting || state.session?.phase === "starting",
    needsTap: state.needsTap,
    error: state.error,
    async start(tripTitle: string, minutes: number): Promise<void> {
      if (sharing && roomId && tripId)
        await sharing.start({ roomId, tripId, tripTitle }, minutes);
    },
    /** Measure again after a tap: the browser may ask for permission. */
    async refresh(): Promise<void> {
      await sharing?.refresh(true);
      look();
    },
    /** Off on this device and on the person's other ones. */
    async stop(): Promise<void> {
      await sharing?.stop();
      look();
    },
  };
}
export type Locations = ReturnType<typeof useLocations>;
