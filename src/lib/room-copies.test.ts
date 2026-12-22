import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleTrip, type Trip } from "./model";
import type { TripRoom } from "./room-client";
import { roomCopies } from "./room-copies";
import {
  copyTripId,
  ORGANIZER_NAME,
  planPublished,
  publishedFromHere,
  rememberPublished,
  sharedPlan,
} from "./shared-plan";
import { createAccountStorage } from "./storage";

const owner = "11111111-1111-4111-8111-111111111111";
const stamp = "2026-12-22T10:00:00Z";
const roomOf = (trip: Trip): TripRoom => ({
  id: crypto.randomUUID(),
  owner_id: owner,
  revision: 1,
  updated_at: stamp,
  trip,
  members: [{ user_id: owner, joined_at: stamp, role: "owner" }],
  links: [],
  claims: [],
  files: [],
});
function device(userId: string = crypto.randomUUID()) {
  const storage = createAccountStorage(crypto.randomUUID());
  return {
    userId,
    storage,
    copies: roomCopies({ userId, storage, store: storage.applyRemoteTrip }),
  };
}
const newTrip = (): Trip => ({ ...sampleTrip, id: crypto.randomUUID() });

describe("a friend's copy of the shared plan", () => {
  it("has the same id on every device and keeps own edits", async () => {
    const { userId, storage, copies } = device();
    const room = roomOf(newTrip());
    const { trip } = await copies.openShared(room);
    expect(trip.id).toBe(await copyTripId(userId, room.id));
    expect(trip.id).toMatch(/^[0-9a-f-]{36}$/);
    await storage.saveTrip({ ...trip, title: "Моё название" });
    const again = await copies.openShared(room);
    expect(again.trip.title).toBe("Моё название");
    expect(await storage.loadTrips()).toHaveLength(1);
  });
  it("is recognised when only sync brought it", async () => {
    const { userId, storage, copies } = device();
    const room = roomOf(newTrip());
    const id = await copyTripId(userId, room.id);
    await storage.saveTrip({ ...room.trip, id });
    expect((await copies.openShared(room)).trip.id).toBe(id);
    expect(await storage.getTripRooms(id)).toEqual([room.id]);
  });
  it("gets a new id after it was deleted", async () => {
    const { storage, copies } = device();
    const room = roomOf(newTrip());
    const { trip } = await copies.openShared(room);
    await storage.removeTrip(trip.id);
    expect((await copies.openShared(room)).trip.id).not.toBe(trip.id);
  });
});

describe("refreshing a copy by hand", () => {
  it("takes the organizer's plan and keeps what the friend added", async () => {
    const { storage, copies } = device();
    const room = roomOf(newTrip());
    const { trip } = await copies.openShared(room);
    const own = { ...trip.events[0], id: "own", title: "Мой рейс" };
    await storage.saveTrip({ ...trip, events: [...trip.events, own] });
    const later = {
      ...room,
      revision: 2,
      trip: {
        ...room.trip,
        events: room.trip.events.map((event) =>
          event.id === "walk" ? { ...event, time: "19:00" } : event,
        ),
      },
    };
    const { trip: updated } = await copies.saveCopy(later);
    const time = (id: string) => updated.events.find((e) => e.id === id)?.time;
    expect(time("walk")).toBe("19:00");
    expect(time("own")).toBe(own.time);
    expect(updated.followed).toMatchObject({ revision: 2, plan: later.trip });
  });
});

describe("a copy without the organizer's version", () => {
  it("names the events the organizer does not have", async () => {
    const { storage, copies } = device();
    const room = roomOf(newTrip());
    const cancelled = { ...room.trip.events[0], id: "x", title: "Отменён" };
    const old = await storage.saveTrip({
      ...room.trip,
      id: crypto.randomUUID(),
      events: [...room.trip.events, cancelled],
    });
    await storage.setRoomCopy(room.id, old.id);
    expect((await copies.saveCopy(room)).message).toContain("«Отменён»");
  });
  it("stays as is when the friend prefers it, and says so later", async () => {
    const { storage, copies } = device();
    const room = roomOf(newTrip());
    const old = await storage.saveTrip({
      ...room.trip,
      id: crypto.randomUUID(),
      events: room.trip.events.slice(1),
    });
    await storage.setRoomCopy(room.id, old.id);
    await copies.keepMine(room);
    const { trip, message } = await copies.saveCopy(room);
    expect(trip.events).toHaveLength(room.trip.events.length - 1);
    expect(message).toContain("Новых изменений нет");
  });
});

describe("the organizer's own link", () => {
  it("opens the original and never makes a twin of it", async () => {
    const { storage, copies } = device(owner);
    const room = roomOf(newTrip());
    await expect(copies.openShared(room)).rejects.toThrow(/синхронизации/);
    expect(await storage.loadTrips()).toEqual([]);
    await storage.saveTrip(room.trip);
    expect((await copies.openShared(room)).trip.id).toBe(room.trip.id);
  });
  it("still finds a trip restored from the trash", async () => {
    const { storage, copies } = device(owner);
    const saved = await storage.saveTrip(newTrip());
    const room = roomOf(sharedPlan(saved));
    await storage.setRoomCopy(room.id, saved.id);
    await storage.removeTrip(saved.id);
    const [entry] = await storage.listTrash();
    const restored = await storage.restoreFromTrash(entry.key);
    expect(await storage.getTripRooms(restored.id)).toEqual([room.id]);
    expect((await copies.openShared(room)).trip.id).toBe(restored.id);
    expect(planPublished(restored, room)).toBe(true);
  });
});

describe("the published plan", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    return () => vi.unstubAllGlobals();
  });
  it("names the organizer instead of 'Вы'", () => {
    const names = sharedPlan(sampleTrip).members.map(({ name }) => name);
    expect(names).toContain(ORGANIZER_NAME);
    expect(names).not.toContain("Вы");
  });
  it("tells this device's version from another device's", async () => {
    const room = roomOf(newTrip());
    expect(await publishedFromHere(owner, room)).toBe(false);
    await rememberPublished(owner, room);
    expect(await publishedFromHere(owner, { ...room, revision: 5 })).toBe(true);
    const newer = { ...room, trip: { ...room.trip, title: "Новее" } };
    expect(await publishedFromHere(owner, newer)).toBe(false);
  });
});
