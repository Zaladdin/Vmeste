import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleTrip, type Trip } from "./model";
import {
  PlanChangedError,
  replaceShared,
  updateSharedPlans,
  type RoomMemos,
} from "./plan-updates";
import type { TripRoom } from "./room-client";
import { roomCopies } from "./room-copies";
import {
  expectPublished,
  ORGANIZER_NAME,
  rememberPublished,
  sharedPlan,
} from "./shared-plan";
import { createAccountStorage } from "./storage";
import { withPrice } from "./trip-costs";

const server = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(),
  reads: 0,
  offline: false,
  noPrices: false,
}));
vi.mock("./room-client", async (original) => {
  const real = await original<typeof import("./room-client")>();
  const get = (id: string) => {
    if (server.offline) throw new real.RoomClientError("ROOM_UNAVAILABLE");
    return server.rooms.get(id) as import("./room-client").TripRoom;
  };
  return {
    ...real,
    listRooms: async () =>
      [...server.rooms.keys()].map((id) => {
        const { owner_id, trip, revision, updated_at } = get(id);
        return { id, owner_id, title: trip.title, revision, updated_at };
      }),
    readRoom: async (_user: string, id: string) => {
      server.reads++;
      return get(id);
    },
    publishRoom: async (_u: string, id: string, trip: Trip, seen: number) => {
      const room = get(id);
      if (room.revision !== seen)
        throw new real.RoomClientError("ROOM_CONFLICT");
      if (server.noPrices && trip.events.some((event) => event.price))
        throw new real.RoomClientError("ROOM_PRICES_NOT_READY");
      const { revision: _r, expenses: _e, followed: _f, ...plan } = trip;
      const next = { ...room, trip: plan, revision: seen + 1 };
      server.rooms.set(id, next);
      return next;
    },
  };
});

const owner = "11111111-1111-4111-8111-111111111111";
const friend = "22222222-2222-4222-8222-222222222222";
const stamp = "2026-12-22T10:00:00Z";
const inRoom = (id: string) => server.rooms.get(id) as TripRoom;
function publishAs(roomId: string, change: (trip: Trip) => Trip) {
  const room = inRoom(roomId);
  server.rooms.set(roomId, {
    ...room,
    trip: change(room.trip),
    revision: room.revision + 1,
  });
}
const retime = (time: string) => (trip: Trip) => ({
  ...trip,
  events: trip.events.map((e) => (e.id === "walk" ? { ...e, time } : e)),
});
const walk = (trip?: Trip) => trip?.events.find((e) => e.id === "walk");

function device(userId: string) {
  const storage = createAccountStorage(crypto.randomUUID());
  const memos: RoomMemos = new Map();
  const state = { free: true };
  return {
    storage,
    state,
    copies: roomCopies({ userId, storage, store: storage.applyRemoteTrip }),
    round: () =>
      updateSharedPlans({
        userId,
        storage,
        memos,
        canApply: () => state.free,
        apply: storage.applyRemoteTrip,
      }),
    trip: async (id: string) =>
      (await storage.loadTrips()).find((item) => item.id === id),
  };
}
async function shared() {
  const trip: Trip = { ...sampleTrip, id: crypto.randomUUID() };
  const { revision: _r, expenses: _e, ...plan } = sharedPlan(trip);
  const room: TripRoom = {
    id: crypto.randomUUID(),
    owner_id: owner,
    revision: 1,
    updated_at: stamp,
    trip: plan,
    members: [
      { user_id: owner, joined_at: stamp },
      { user_id: friend, joined_at: stamp },
    ],
    links: [],
  };
  server.rooms.set(room.id, room);
  return { trip, room };
}

beforeEach(() => {
  server.rooms.clear();
  server.reads = 0;
  server.offline = false;
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
  return () => vi.unstubAllGlobals();
});

describe("the organizer's device", () => {
  async function organizer() {
    const { trip, room } = await shared();
    const own = device(owner);
    const saved = await own.storage.saveTrip(trip);
    await own.round();
    return { ...own, saved, room };
  }
  it("sends an edit to the room, still hiding 'Вы'", async () => {
    const { storage, round, saved, room } = await organizer();
    await storage.saveTrip(retime("19:00")(saved));
    await round();
    expect(walk(inRoom(room.id).trip)?.time).toBe("19:00");
    expect(inRoom(room.id).trip.members[0].name).toBe(ORGANIZER_NAME);
    await round();
    expect(inRoom(room.id).revision).toBe(2);
  });
  it("sends an edit made offline once the connection is back", async () => {
    const { storage, round, saved, room } = await organizer();
    await storage.saveTrip(retime("19:00")(saved));
    server.offline = true;
    await expect(round()).rejects.toThrow();
    server.offline = false;
    await round();
    expect(walk(inRoom(room.id).trip)?.time).toBe("19:00");
  });
  it("recognises its own plan when the server's answer was lost", async () => {
    const { storage, round, saved, room } = await organizer();
    const first = await storage.saveTrip(retime("19:00")(saved));
    await expectPublished(owner, room.id, sharedPlan(first, room));
    publishAs(room.id, () => sharedPlan(first, room));
    await storage.saveTrip(retime("20:00")(first));
    await round();
    expect(walk(inRoom(room.id).trip)?.time).toBe("20:00");
  });
  it("never overwrites a plan published from another device", async () => {
    const { storage, round, saved, room } = await organizer();
    publishAs(room.id, retime("21:00"));
    await storage.saveTrip(retime("19:00")(saved));
    expect((await round()).problems).toEqual({});
    expect((await round()).problems[saved.id]?.kind).toBe("elsewhere");
    expect(walk(inRoom(room.id).trip)?.time).toBe("21:00");
  });
  it("goes on by itself after sync brings the other device's trip", async () => {
    const { storage, round, saved, room } = await organizer();
    publishAs(room.id, retime("21:00"));
    await round();
    const synced = await storage.applyRemoteTrip(
      retime("21:00")(saved),
      saved.revision ?? 0,
    );
    expect((await round()).problems).toEqual({});
    await storage.saveTrip(retime("22:00")(synced));
    await round();
    expect(walk(inRoom(room.id).trip)?.time).toBe("22:00");
  });
  it("replaces the shared plan only when it is the one on screen", async () => {
    const { trip, room } = await shared();
    const mine = retime("19:00")(trip);
    await rememberPublished(owner, room);
    publishAs(room.id, retime("21:00"));
    await expect(replaceShared(owner, mine, room)).rejects.toThrow(
      PlanChangedError,
    );
    await replaceShared(owner, mine, inRoom(room.id));
    expect(walk(inRoom(room.id).trip)?.time).toBe("19:00");
  });
});

describe("a friend's device", () => {
  async function joined() {
    const { room } = await shared();
    const own = device(friend);
    const { trip } = await own.copies.openShared(room);
    await own.round();
    return { ...own, id: trip.id, room };
  }
  it("receives the organizer's change and remembers it as news", async () => {
    const { round, trip, id, room, storage } = await joined();
    publishAs(room.id, retime("19:00"));
    expect((await round()).updated.map((item) => item.id)).toEqual([id]);
    expect(walk(await trip(id))?.time).toBe("19:00");
    expect(walk(await storage.getSeenPlan(room.id))?.time).toBe("18:00");
    expect(walk((await trip(id))?.followed?.plan)?.time).toBe("19:00");
    expect((await round()).updated).toEqual([]);
  });
  it("keeps the friend's own event through an update", async () => {
    const { round, trip, id, room, storage } = await joined();
    const mine = (await trip(id))!;
    const own = { ...mine.events[2], id: "own", title: "Мой ужин" };
    await storage.saveTrip({ ...mine, events: [...mine.events, own] });
    publishAs(room.id, retime("19:00"));
    await round();
    const events = (await trip(id))?.events ?? [];
    expect(events.map((e) => e.id)).toContain("own");
    expect(walk(await trip(id))?.time).toBe("19:00");
    expect(inRoom(room.id).trip.events.map((e) => e.id)).not.toContain("own");
  });
  it("waits while a form is open", async () => {
    const { round, trip, id, room, state } = await joined();
    publishAs(room.id, retime("19:00"));
    state.free = false;
    expect((await round()).waiting).toBe(true);
    expect(walk(await trip(id))?.time).toBe("18:00");
    state.free = true;
    await round();
    expect(walk(await trip(id))?.time).toBe("19:00");
  });
  it("does not undo on a second device what was changed after an update", async () => {
    const phone = await joined();
    const { room, id } = phone;
    const laptop = device(friend);
    await laptop.storage.applyRemoteTrip((await phone.trip(id))!, null);
    await laptop.round();
    publishAs(room.id, (plan) => ({
      ...retime("19:00")(plan),
      events: [
        ...retime("19:00")(plan).events,
        { ...plan.events[0], id: "new", title: "Экскурсия" },
      ],
    }));
    await phone.round();
    const updated = (await phone.trip(id))!;
    await phone.storage.saveTrip({
      ...retime("20:00")(updated),
      events: retime("20:00")(updated).events.filter((e) => e.id !== "new"),
    });
    // Sync brings the edited copy to the laptop before its next round.
    const before = (await laptop.trip(id))!;
    await laptop.storage.applyRemoteTrip(
      (await phone.trip(id))!,
      before.revision ?? 0,
    );
    await laptop.round();
    const result = (await laptop.trip(id))!;
    expect(walk(result)?.time).toBe("20:00");
    expect(result.events.map((e) => e.id)).not.toContain("new");
  });
  it("does not read rooms that have not changed", async () => {
    const { round } = await joined();
    const { reads } = server;
    await round();
    expect(server.reads).toBe(reads);
  });
  it("follows a copy that sync brought under a new id", async () => {
    const { trip, id, room } = await joined();
    const laptop = device(friend);
    const moved = { ...(await trip(id))!, id: crypto.randomUUID() };
    await laptop.storage.applyRemoteTrip(moved, null);
    publishAs(room.id, retime("19:00"));
    await laptop.round();
    expect(walk(await laptop.trip(moved.id))?.time).toBe("19:00");
    expect((await laptop.copies.openShared(room)).trip.id).toBe(moved.id);
  });
  it("does not bring back a copy the friend deleted", async () => {
    const { round, id, room, storage } = await joined();
    await storage.removeTrip(id);
    publishAs(room.id, retime("19:00"));
    await round();
    expect(await storage.loadTrips()).toEqual([]);
  });
  it("asks when it is unknown which version is newer", async () => {
    const { room } = await shared();
    const own = device(friend);
    const old = await own.storage.saveTrip({
      ...retime("11:00")(room.trip),
      id: crypto.randomUUID(),
    });
    await own.storage.setRoomCopy(room.id, old.id);
    await own.round();
    expect((await own.round()).problems[old.id]?.kind).toBe("differs");
    // The question stays after an edit instead of blinking.
    await own.storage.saveTrip({ ...old, destination: "Рим" });
    expect((await own.round()).problems[old.id]?.kind).toBe("differs");
    expect(walk(await own.trip(old.id))?.time).toBe("11:00");
    await own.copies.saveCopy(room);
    expect((await own.round()).problems).toEqual({});
    expect(walk(await own.trip(old.id))?.time).toBe("18:00");
  });
  it("does not let one broken room stop the others", async () => {
    const { round, trip, id, room } = await joined();
    const broken = crypto.randomUUID();
    server.rooms = new Map<string, unknown>([
      [broken, { ...room, id: broken, owner_id: owner, trip: null }],
      ...server.rooms,
    ]);
    // The list itself needs a title.
    server.rooms.set(broken, { ...room, id: broken, trip: { title: "?" } });
    publishAs(room.id, retime("19:00"));
    await round();
    expect(walk(await trip(id))?.time).toBe("19:00");
  });
});

describe("a server that does not know prices yet", () => {
  it("gets the plan by itself later, however many times it refused", async () => {
    const { trip, room } = await shared();
    const phone = device(owner);
    await phone.storage.saveTrip(trip);
    await rememberPublished(owner, room);
    server.noPrices = true;
    try {
      for (let amount = 1; amount <= 7; amount++) {
        const current = (await phone.trip(trip.id))!;
        await phone.storage.saveTrip(
          withPrice(current, "hotel", { amount, currency: "EUR" }),
        );
        const { problems } = await phone.round();
        expect(problems[trip.id]).toMatchObject({ kind: "failed" });
      }
    } finally {
      server.noPrices = false;
    }
    const current = (await phone.trip(trip.id))!;
    await phone.storage.saveTrip({ ...current, title: "Новое название" });
    expect((await phone.round()).problems).toEqual({});
    expect(inRoom(room.id).trip.title).toBe("Новое название");
    expect(inRoom(room.id).trip.events[1].price?.amount).toBe(7);
  });
});
