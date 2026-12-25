import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLocationSharing,
  endSharing,
  PlaceError,
  readSession,
  SHARING_EVENT,
} from "./location-sharing";

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";
const ROOM2 = "44444444-4444-4444-8444-444444444444";
const HOUR = 3_600_000;

/** The rules of supabase/migrations/202612250001_room_locations.sql. */
const server = vi.hoisted(() => ({
  row: undefined as
    { room: string; session: string; lat: number; expires: number } | undefined,
  offline: false,
  /** The place is stored but the answer does not arrive. */
  loseAnswer: false,
  missing: false,
  room: true,
  /** Runs once, when a start or an update has reached the server. */
  onShare: undefined as (() => unknown) | undefined,
  stops: [] as string[],
  calls: [] as string[],
}));
vi.mock("./room-client", async (original) => {
  const real = await original<typeof import("./room-client")>();
  const fail = (code: import("./room-client").RoomErrorCode): never => {
    throw new real.RoomClientError(code);
  };
  return {
    ...real,
    roomRpc: async (
      user: string,
      name: string,
      args: Record<string, unknown>,
    ) => {
      server.calls.push(name);
      if (server.offline) fail("ROOM_UNAVAILABLE");
      if (server.missing) fail("ROOM_NOT_READY");
      if (name === "stop_trip_room_location") {
        const ended = args.p_sessions as string[];
        if (server.row && (args.p_all || ended.includes(server.row.session))) {
          ended.push(server.row.session);
          server.row = undefined;
        }
        server.stops.push(...ended);
        return null;
      }
      if (!server.room) fail("ROOM_NOT_FOUND");
      if (name === "share_trip_room_location") {
        const { p_room_id: room, p_session: session } = args as {
          p_room_id: string;
          p_session: string;
        };
        const reached = server.onShare;
        server.onShare = undefined;
        await reached?.();
        if (server.stops.includes(session)) fail("ROOM_LOCATION_ENDED");
        if (args.p_minutes)
          server.row = {
            room,
            session,
            lat: args.p_lat as number,
            expires: Date.now() + (args.p_minutes as number) * 60_000,
          };
        else if (server.row?.session !== session || server.row.room !== room)
          fail("ROOM_LOCATION_ENDED");
        else server.row = { ...server.row, lat: args.p_lat as number };
        if (server.loseAnswer) fail("ROOM_UNAVAILABLE");
      }
      return {
        now: new Date().toISOString(),
        members: [
          {
            user_id: user,
            owner: true,
            name: null,
            location: server.row
              ? {
                  lat: server.row.lat,
                  lon: 12,
                  accuracy: 5,
                  measured_at: new Date().toISOString(),
                  expires_at: new Date(server.row.expires).toISOString(),
                }
              : null,
          },
          { user_id: FRIEND, owner: false, name: "Анна", location: null },
        ],
      };
    },
  };
});

const place = { lat: 41, lon: 12, accuracy: 5, ageSeconds: 0 };
const room = { roomId: ROOM, tripId: "trip", tripTitle: "Рим" };

beforeEach(() => {
  Object.assign(server, {
    row: undefined,
    offline: false,
    loseAnswer: false,
    missing: false,
    room: true,
    onShare: undefined,
    stops: [],
    calls: [],
  });
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  vi.useRealTimers();
});

describe("showing the own place", () => {
  it("measures nothing and sends nothing until it is switched on", async () => {
    const measure = vi.fn(async () => place);
    const sharing = createLocationSharing({ userId: ME, measure });
    sharing.allow();
    await sharing.refresh();
    expect(measure).not.toHaveBeenCalled();
    expect(server.calls).toEqual([]);
  });

  it("starts, moves the place and stops", async () => {
    const onPlaces = vi.fn();
    let at = place;
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => at,
      onPlaces,
    });
    await sharing.start(room, 60);
    expect(sharing.get()).toMatchObject({
      starting: false,
      error: "",
      session: { roomId: ROOM, phase: "on" },
    });
    const left = sharing.get().session!.expiresAt - Date.now();
    expect(Math.abs(left - HOUR)).toBeLessThan(5000);
    expect(onPlaces).toHaveBeenCalledWith(ROOM, expect.any(Array));

    at = { ...place, lat: 42 };
    await sharing.refresh();
    expect(server.row?.lat).toBe(42);

    await sharing.stop();
    expect(server.row).toBeUndefined();
    expect(sharing.get().session).toBeUndefined();
    expect(readSession(ME)).toBeUndefined();
  });

  it("does not send a place measured while being switched off", async () => {
    let finish = (_: typeof place) => {};
    const measure = vi
      .fn<() => Promise<typeof place>>()
      .mockResolvedValueOnce(place)
      .mockImplementationOnce(() => new Promise((done) => (finish = done)));
    const sharing = createLocationSharing({ userId: ME, measure });
    await sharing.start(room, 60);
    const update = sharing.refresh();
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2));
    const stopped = sharing.stop();
    expect(sharing.get().session?.phase).toBe("stopping");
    finish({ ...place, lat: 50 });
    await Promise.all([update, stopped]);
    expect(server.calls).toEqual([
      "share_trip_room_location",
      "stop_trip_room_location",
    ]);
    expect(server.row).toBeUndefined();
  });

  it("finishes a stop made offline and sends no place meanwhile", async () => {
    const measure = vi.fn(async () => place);
    const sharing = createLocationSharing({ userId: ME, measure });
    await sharing.start(room, 60);
    server.offline = true;
    await sharing.stop();
    expect(sharing.get().session?.phase).toBe("stopping");
    expect(server.row).toBeDefined();
    // Also after the app was closed.
    server.offline = false;
    const later = createLocationSharing({ userId: ME, measure });
    await later.refresh();
    expect(server.row).toBeUndefined();
    expect(later.get().session).toBeUndefined();
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it("takes the place back when the answer to the start is lost", async () => {
    server.loseAnswer = true;
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 60);
    expect(server.row).toBeUndefined();
    expect(sharing.get().session).toBeUndefined();
    expect(sharing.get().error).not.toBe("");
  });

  it("explains a refused permission and does not count as on", async () => {
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => {
        throw new PlaceError("denied");
      },
    });
    await sharing.start(room, 60);
    expect(sharing.get().session).toBeUndefined();
    expect(sharing.get().error).toContain("Разрешите");
    expect(server.calls).toEqual([]);
  });

  it("stays on in the first trip when the second one refuses", async () => {
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 60);
    server.room = false;
    await sharing.start({ ...room, roomId: ROOM2, tripId: "other" }, 60);
    expect(sharing.get().session).toMatchObject({ roomId: ROOM, phase: "on" });
    server.room = true;
    await sharing.start({ ...room, roomId: ROOM2, tripId: "other" }, 60);
    expect(sharing.get().session).toMatchObject({ roomId: ROOM2, phase: "on" });
    expect(server.row?.room).toBe(ROOM2);
  });

  it("goes off when another device took over or the time is up", async () => {
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 60);
    server.row = { ...server.row!, session: ROOM2 };
    await sharing.refresh();
    expect(sharing.get().session).toBeUndefined();
    expect(server.row?.session).toBe(ROOM2);

    await sharing.start(room, 60);
    const sent = server.calls.length;
    vi.useFakeTimers({ now: Date.now() + HOUR + 10_000 });
    await sharing.refresh();
    expect(sharing.get().session).toBeUndefined();
    expect(server.calls).toHaveLength(sent);
  });

  it("asks for a tap after reopening unless the browser has agreed", async () => {
    const first = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await first.start(room, 60);
    first.close();
    const measure = vi.fn(async () => ({ ...place, lat: 43 }));
    const next = createLocationSharing({ userId: ME, measure });
    await next.refresh();
    expect(next.get().needsTap).toBe(true);
    expect(measure).not.toHaveBeenCalled();
    await next.refresh(true);
    expect(next.get().needsTap).toBe(false);
    expect(server.row?.lat).toBe(43);
  });

  it("leaves a start of another tab alone and clears an abandoned one", async () => {
    const saved = (startedAt: number) =>
      localStorage.setItem(
        `vmeste-location:${ME}`,
        JSON.stringify({
          ...room,
          session: ROOM2,
          expiresAt: Date.now() + HOUR,
          phase: "starting",
          startedAt,
        }),
      );
    saved(Date.now());
    await createLocationSharing({ userId: ME }).refresh();
    expect(server.calls).toEqual([]);
    saved(Date.now() - 2 * 60_000);
    await createLocationSharing({ userId: ME }).refresh();
    expect(server.calls).toEqual(["stop_trip_room_location"]);
    expect(readSession(ME)).toBeUndefined();
  });

  it("stops at sign-out, or right after the next sign-in", async () => {
    const start = async () => {
      const sharing = createLocationSharing({
        userId: ME,
        measure: async () => place,
      });
      await sharing.start(room, 60);
      sharing.close();
    };
    await start();
    await endSharing(ME);
    expect(server.row).toBeUndefined();
    expect(readSession(ME)).toBeUndefined();

    await start();
    server.offline = true;
    await expect(endSharing(ME)).rejects.toThrow();
    server.offline = false;
    await createLocationSharing({ userId: ME }).refresh();
    expect(server.row).toBeUndefined();
  });

  it("tells the server at once, without waiting for a measurement", async () => {
    const measure = vi
      .fn<() => Promise<typeof place>>()
      .mockResolvedValueOnce(place)
      .mockImplementation(() => new Promise(() => {}));
    const sharing = createLocationSharing({ userId: ME, measure });
    await sharing.start(room, 60);
    void sharing.refresh();
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2));
    await sharing.stop();
    expect(server.row).toBeUndefined();
    // A later sharing is not blocked by the measurement that never came.
    measure.mockResolvedValue(place);
    await sharing.start(room, 60);
    expect(server.row).toBeDefined();
  });

  it("switches off the device that took over, too", async () => {
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 60);
    server.row = { ...server.row!, session: ROOM2 };
    await sharing.stop();
    expect(server.row).toBeUndefined();
  });

  it("stays off when stopped or signed out while the start is on its way", async () => {
    const start = async (off: () => unknown) => {
      const sharing = createLocationSharing({
        userId: ME,
        measure: async () => place,
      });
      server.onShare = off;
      await sharing.start(room, 60);
      return sharing;
    };
    const signedOut = await start(() => endSharing(ME));
    expect(server.row).toBeUndefined();
    expect(signedOut.get().session).toBeUndefined();

    // The stop does not get through: it is repeated, never forgotten.
    const cut = await start(async () => {
      server.offline = true;
      await endSharing(ME).catch(() => undefined);
    });
    expect(cut.get().session?.phase).toBe("stopping");
    server.offline = false;
    await cut.refresh();
    expect(server.row).toBeUndefined();
    expect(cut.get().session).toBeUndefined();
  });

  it("drops a start when another tab switches off during the measurement", async () => {
    let finish = (_: typeof place) => {};
    const measure = vi
      .fn<() => Promise<typeof place>>()
      .mockResolvedValueOnce(place)
      .mockImplementationOnce(() => new Promise((done) => (finish = done)));
    const sharing = createLocationSharing({ userId: ME, measure });
    await sharing.start(room, 60);
    const second = sharing.start({ ...room, roomId: ROOM2 }, 60);
    const otherTab = createLocationSharing({ userId: ME });
    await otherTab.stop();
    finish(place);
    await second;
    expect(server.row).toBeUndefined();
    expect(sharing.get().session).toBeUndefined();
  });

  it("notices an end elsewhere while waiting for a tap, and the time", async () => {
    const first = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await first.start(room, 60);
    first.close();
    const waiting = createLocationSharing({ userId: ME });
    await waiting.refresh();
    expect(waiting.get().session).toBeDefined();
    server.row = undefined;
    await waiting.refresh();
    expect(waiting.get().session).toBeUndefined();

    const next = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await next.start(room, 60);
    server.offline = true;
    vi.useFakeTimers({ now: Date.now() + HOUR + 10_000 });
    next.expire();
    expect(next.get().session).toBeUndefined();
  });

  it("repeats a failed switch for as long as the first place is seen", async () => {
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 24 * 60);
    server.offline = true;
    await sharing.start({ ...room, roomId: ROOM2, tripId: "other" }, 60);
    vi.useFakeTimers({ now: Date.now() + 2 * HOUR });
    sharing.expire();
    server.offline = false;
    await sharing.refresh();
    expect(server.row).toBeUndefined();
    expect(sharing.get().session).toBeUndefined();
  });

  it("signs out of a start that is still looking for the place", async () => {
    const events = new EventTarget();
    vi.stubGlobal("dispatchEvent", (event: Event) =>
      events.dispatchEvent(event),
    );
    let finish = (_: typeof place) => {};
    const sharing = createLocationSharing({
      userId: ME,
      measure: () => new Promise((done) => (finish = done)),
    });
    events.addEventListener(SHARING_EVENT, sharing.cancel);
    const started = sharing.start(room, 60);
    await endSharing(ME);
    finish(place);
    await started;
    expect(server.calls).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("signs out of a sharing that the browser could not store", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => undefined,
    });
    const sharing = createLocationSharing({
      userId: ME,
      measure: async () => place,
    });
    await sharing.start(room, 60);
    expect(sharing.get().session?.phase).toBe("on");
    expect(server.row).toBeDefined();
    await endSharing(ME);
    expect(server.row).toBeUndefined();
    expect(readSession(ME)).toBeUndefined();
  });
});
