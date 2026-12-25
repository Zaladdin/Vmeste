import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import { followPlan, mergePlan } from "./plan-merge";
import {
  EMPTY_SYNC_STATE,
  LocalChangedError,
  parseSyncState,
  syncTrips,
  type SyncLocal,
  type SyncState,
} from "./sync";
import {
  SyncConflictError,
  type RemoteTrip,
  type SyncRemote,
} from "./sync-client";

/** A device: trips with a local revision counter, like the real storage. */
function device(
  initial: Trip[] = [],
): SyncLocal & { trips: Map<string, Trip> } {
  const trips = new Map(
    initial.map((t) => [t.id, { ...t, revision: t.revision ?? 1 }]),
  );
  return {
    trips,
    async loadTrips() {
      return [...trips.values()];
    },
    async applyRemote(trip, expected) {
      const current = trips.get(trip.id);
      if (
        expected === null
          ? current !== undefined
          : current?.revision !== expected
      )
        throw new LocalChangedError();
      const saved = { ...trip, revision: (current?.revision ?? 0) + 1 };
      trips.set(trip.id, saved);
      return saved;
    },
    async remove(id, expected) {
      if (trips.has(id) && trips.get(id)?.revision !== expected)
        throw new LocalChangedError();
      trips.delete(id);
    },
  };
}

/** The server: one row per trip with revision, deletion and time. */
function cloud(): SyncRemote & { rows: Map<string, RemoteTrip> } {
  const rows = new Map<string, RemoteTrip>();
  let clock = 0;
  const stamp = () =>
    new Date(Date.UTC(2027, 0, 1, 0, 0, ++clock)).toISOString();
  return {
    rows,
    async list(since) {
      return [...rows.values()]
        .filter((row) => !since || row.updated_at > since)
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    },
    async push(tripId, data, base) {
      const row = rows.get(tripId);
      if ((row?.revision ?? 0) !== base) throw new SyncConflictError();
      const revision = base + 1;
      rows.set(tripId, {
        trip_id: tripId,
        data,
        revision,
        deleted: false,
        updated_at: stamp(),
      });
      return revision;
    },
    async remove(tripId, base) {
      const row = rows.get(tripId);
      if (!row) return 0;
      if (row.revision !== base) throw new SyncConflictError();
      rows.set(tripId, {
        trip_id: tripId,
        data: null,
        revision: base + 1,
        deleted: true,
        updated_at: stamp(),
      });
      return base + 1;
    },
  };
}

const trip = (id: string, title = id): Trip => ({ ...sampleTrip, id, title });

describe("trip sync between two devices", () => {
  it("uploads trips from the phone and shows them on the computer", async () => {
    const server = cloud();
    const phone = device([trip("rome", "Рим")]);
    const computer = device([trip("baku", "Баку")]);
    const phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const result = await syncTrips(computer, server, EMPTY_SYNC_STATE);
    expect(result.changed).toBe(true);
    expect([...computer.trips.keys()].sort()).toEqual(["baku", "rome"]);
    await syncTrips(phone, server, phoneState);
    expect([...phone.trips.keys()].sort()).toEqual(["baku", "rome"]);
    expect(server.rows.get("rome")?.data).not.toHaveProperty("revision");
  });

  it("does not double the same new trip saved on two devices", async () => {
    const server = cloud();
    await syncTrips(device([trip("rome")]), server, EMPTY_SYNC_STATE);
    const phone = device([trip("rome")]);
    const result = await syncTrips(phone, server, EMPTY_SYNC_STATE);
    expect(result.conflicts).toEqual([]);
    expect([...phone.trips.keys()]).toEqual(["rome"]);
  });

  it("uploads a trip whose id was deleted before this device's last pull", async () => {
    const server = cloud();
    const phone = device([trip("rome")]);
    const { state } = await syncTrips(phone, server, EMPTY_SYNC_STATE);
    phone.trips.delete("rome");
    await syncTrips(phone, server, state);
    const laptop = device([trip("rome", "Снова Рим")]);
    const late = { trips: {}, lastPulledAt: "2028-01-01T00:00:00.000Z" };
    const first = await syncTrips(laptop, server, late);
    await syncTrips(laptop, server, first.state);
    expect(server.rows.get("rome")).toMatchObject({ deleted: false });
    expect([...laptop.trips.values()].map((t) => t.title)).toEqual([
      "Снова Рим",
    ]);
  });

  it("brings an edit from one device to the other without a conflict", async () => {
    const server = cloud();
    const phone = device([trip("rome", "Рим")]);
    let phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const computer = device();
    let computerState = (await syncTrips(computer, server, EMPTY_SYNC_STATE))
      .state;

    const edited = computer.trips.get("rome")!;
    computer.trips.set("rome", {
      ...edited,
      title: "Рим и Флоренция",
      revision: edited.revision! + 1,
    });
    computerState = (await syncTrips(computer, server, computerState)).state;

    const result = await syncTrips(phone, server, phoneState);
    phoneState = result.state;
    expect(result.conflicts).toEqual([]);
    expect(phone.trips.get("rome")?.title).toBe("Рим и Флоренция");
    // Nothing more to do on the next round.
    expect((await syncTrips(phone, server, phoneState)).changed).toBe(false);
    expect(computerState.trips.rome.cloudRevision).toBe(2);
  });

  it("keeps both versions when a trip changed on two devices", async () => {
    const server = cloud();
    const phone = device([trip("rome", "Рим")]);
    const phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const computer = device();
    const computerState = (await syncTrips(computer, server, EMPTY_SYNC_STATE))
      .state;

    const onComputer = computer.trips.get("rome")!;
    computer.trips.set("rome", {
      ...onComputer,
      title: "С компьютера",
      revision: onComputer.revision! + 1,
    });
    await syncTrips(computer, server, computerState);
    const onPhone = phone.trips.get("rome")!;
    phone.trips.set("rome", {
      ...onPhone,
      title: "С телефона",
      revision: onPhone.revision! + 1,
    });

    const result = await syncTrips(phone, server, phoneState);
    expect(result.conflicts).toEqual(["С телефона"]);
    const titles = [...phone.trips.values()].map((t) => t.title).sort();
    expect(titles).toEqual([
      "С компьютера",
      "С телефона (копия с этого устройства)",
    ]);
    // The copy is uploaded too, so the computer gets it on its next round.
    expect([...server.rows.values()].filter((r) => !r.deleted)).toHaveLength(2);
  });

  it("removes a trip deleted on another device", async () => {
    const server = cloud();
    const phone = device([trip("rome")]);
    let phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const computer = device();
    const computerState = (await syncTrips(computer, server, EMPTY_SYNC_STATE))
      .state;

    computer.trips.delete("rome");
    await syncTrips(computer, server, computerState);
    expect(server.rows.get("rome")?.deleted).toBe(true);

    phoneState = (await syncTrips(phone, server, phoneState)).state;
    expect(phone.trips.has("rome")).toBe(false);
    expect(phoneState.trips.rome).toBeUndefined();
  });

  it("does not delete a trip that was edited after another device deleted it", async () => {
    const server = cloud();
    const phone = device([trip("rome")]);
    const phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const computer = device();
    const computerState = (await syncTrips(computer, server, EMPTY_SYNC_STATE))
      .state;
    computer.trips.delete("rome");
    await syncTrips(computer, server, computerState);

    const kept = phone.trips.get("rome")!;
    phone.trips.set("rome", {
      ...kept,
      title: "Ещё нужна",
      revision: kept.revision! + 1,
    });
    await syncTrips(phone, server, phoneState);
    expect(phone.trips.get("rome")?.title).toBe("Ещё нужна");
    expect(server.rows.get("rome")?.deleted).toBe(false);
  });

  it("keeps what was pulled when sending fails, without duplicating copies", async () => {
    const server = cloud();
    const phone = device([trip("rome", "Рим")]);
    await syncTrips(phone, server, EMPTY_SYNC_STATE);
    const computer = device([trip("baku", "Баку")]);
    const failingPush = {
      ...server,
      push: async () => {
        throw new Error("network down");
      },
    };
    const first = await syncTrips(computer, failingPush, EMPTY_SYNC_STATE);
    expect(first.error).toBeInstanceOf(Error);
    expect(computer.trips.has("rome")).toBe(true);
    expect(first.state.trips.rome.cloudRevision).toBe(1);
    // Next round with the network back: no conflict copy, Baku is uploaded.
    const second = await syncTrips(computer, server, first.state);
    expect(second.conflicts).toEqual([]);
    expect(computer.trips.size).toBe(2);
    expect(server.rows.has("baku")).toBe(true);
  });

  it("never overwrites a local save that races the incoming version", async () => {
    const server = cloud();
    const phone = device([trip("rome", "Рим")]);
    const phoneState = (await syncTrips(phone, server, EMPTY_SYNC_STATE)).state;
    const computer = device();
    const computerState = (await syncTrips(computer, server, EMPTY_SYNC_STATE))
      .state;
    const onPhone = phone.trips.get("rome")!;
    phone.trips.set("rome", { ...onPhone, title: "С телефона", revision: 5 });
    await syncTrips(phone, server, phoneState);

    // The person saves on the computer right after sync read its trips.
    const racing: SyncLocal = {
      ...computer,
      loadTrips: async () => {
        const snapshot = await computer.loadTrips();
        const mine = computer.trips.get("rome")!;
        computer.trips.set("rome", {
          ...mine,
          title: "Только что сохранено",
          revision: (mine.revision ?? 0) + 1,
        });
        return snapshot;
      },
    };
    const result = await syncTrips(racing, server, computerState);
    expect(result.error).toBeUndefined();
    expect(computer.trips.get("rome")?.title).toBe("Только что сохранено");
    // The row is pulled again next time instead of being skipped.
    expect(result.state.lastPulledAt).toBe(computerState.lastPulledAt);
  });

  it("keeps the cursor before a row it cannot read yet", async () => {
    const server = cloud();
    const computer = device();
    await server.push("future", { id: "future", unknownField: true }, 0);
    const result = await syncTrips(computer, server, EMPTY_SYNC_STATE);
    expect(computer.trips.has("future")).toBe(false);
    expect(result.state.lastPulledAt).toBeUndefined();
  });

  it("reads only well-formed saved state", () => {
    expect(
      parseSyncState({
        lastPulledAt: "2027-01-01T00:00:00Z",
        trips: {
          a: { cloudRevision: 2, localRevision: 5 },
          b: { cloudRevision: "x" },
        },
      }),
    ).toEqual({
      lastPulledAt: "2027-01-01T00:00:00Z",
      trips: { a: { cloudRevision: 2, localRevision: 5 } },
    });
    expect(parseSyncState(null)).toEqual(EMPTY_SYNC_STATE);
  });
});

describe("a friend's copy of a shared plan", () => {
  const room = (revision: number, trip: Trip) => ({
    id: "44444444-4444-4444-8444-444444444444",
    revision,
    trip,
  });
  const edit = (id: string, patch: object) => (trip: Trip) => ({
    ...trip,
    events: trip.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
  });
  const remove = (id: string) => (trip: Trip) => ({
    ...trip,
    events: trip.events.filter((e) => e.id !== id),
  });
  const news = edit("walk", { details: "Встреча у моста" });
  /** The organizer's change comes to a device by itself. */
  const update =
    (revision = 2) =>
    (trip: Trip) =>
      followPlan(news(trip), room(revision, news(sampleTrip)));
  const dinner = { ...sampleTrip.events[2], id: "own", title: "Мой ужин" };

  /** Two devices with the same synced copy, which has an own event. */
  async function pair() {
    const server = cloud();
    const copy = {
      ...sampleTrip,
      events: [...sampleTrip.events, dinner],
    };
    const make = (trips: Trip[] = []) => {
      const local = device(trips);
      let state: SyncState = EMPTY_SYNC_STATE;
      const trip = () => local.trips.get(sampleTrip.id)!;
      return {
        trips: local.trips,
        trip,
        event: (id: string) => trip().events.find((e) => e.id === id),
        change: (...steps: ((trip: Trip) => Trip)[]) =>
          local.applyRemote(
            steps.reduce((value, step) => step(value), trip()),
            trip().revision!,
          ),
        async sync() {
          const result = await syncTrips(local, server, state);
          // As after a reload: the state is read back from storage.
          state = parseSyncState(structuredClone(result.state));
          return result;
        },
      };
    };
    const phone = make([followPlan(copy, room(1, sampleTrip))]);
    const laptop = make();
    await phone.sync();
    await laptop.sync();
    return { phone, laptop, server };
  }
  async function settle(
    ...devices: Awaited<ReturnType<typeof pair>>["phone"][]
  ) {
    const conflicts: string[] = [];
    for (const item of [...devices, ...devices])
      conflicts.push(...(await item.sync()).conflicts);
    return conflicts;
  }

  it("joins an update on one device with an edit on the other", async () => {
    const { phone, laptop } = await pair();
    await phone.change(update());
    await laptop.change(edit("own", { time: "20:15" }));
    expect(await settle(phone, laptop)).toEqual([]);
    for (const item of [phone, laptop]) {
      expect(item.trips.size).toBe(1);
      expect(item.event("own")?.time).toBe("20:15");
      expect(item.event("walk")?.details).toBe("Встреча у моста");
      expect(item.trip().followed?.revision).toBe(2);
    }
  });
  it("keeps a note and a removal made on the updated device", async () => {
    const { phone, laptop } = await pair();
    await phone.change(
      update(),
      edit("own", { details: "Столик у окна" }),
      remove("hotel"),
    );
    await laptop.change(edit("flight-out", { details: "Место 12А" }));
    expect(await settle(phone, laptop)).toEqual([]);
    for (const item of [phone, laptop]) {
      expect(item.event("own")?.details).toBe("Столик у окна");
      expect(item.event("flight-out")?.details).toBe("Место 12А");
      expect(item.event("hotel")).toBeUndefined();
    }
  });
  it("sees no conflict when both devices updated by themselves", async () => {
    const { phone, laptop } = await pair();
    await phone.change(update(2), edit("own", { time: "20:15" }));
    await laptop.change(update(3));
    expect(await settle(phone, laptop)).toEqual([]);
    expect(phone.trips.size).toBe(1);
    expect(laptop.event("own")?.time).toBe("20:15");
  });
  it("does not take an older plan of the organizer for an own edit", async () => {
    const { phone, laptop } = await pair();
    const at = (revision: number, plan: Trip, before: Trip) => (trip: Trip) =>
      followPlan(mergePlan(before, trip, plan), room(revision, plan));
    const later = edit("walk", { time: "20:00" })(sampleTrip);
    const back = { ...sampleTrip, destination: "Стамбул, Турция" };
    await phone.change(at(2, later, sampleTrip));
    await laptop.change(at(3, back, sampleTrip));
    await laptop.sync();
    expect(await settle(phone, laptop)).toEqual([]);
    expect(phone.event("walk")?.time).toBe("18:00");
    expect(laptop.trip().destination).toBe("Стамбул, Турция");
  });
  it("does not bring back an organizer's event removed on one device", async () => {
    const { phone, laptop } = await pair();
    const extra = { ...sampleTrip.events[2], id: "new", title: "Экскурсия" };
    const plan = { ...sampleTrip, events: [...sampleTrip.events, extra] };
    const take = (trip: Trip) =>
      followPlan(mergePlan(sampleTrip, trip, plan), room(2, plan));
    await phone.change(take, remove("new"));
    await laptop.change(take);
    await laptop.sync();
    expect(await settle(phone, laptop)).toEqual([]);
    expect(laptop.event("new")).toBeUndefined();
  });
  it("keeps both versions when one device removed what the other changed", async () => {
    const { phone, laptop } = await pair();
    await phone.change(remove("own"));
    await laptop.change(edit("own", { memberIds: ["anna"] }));
    expect(await settle(phone, laptop)).toEqual([sampleTrip.title]);
  });
  it("joins expenses added on both devices", async () => {
    const { phone, laptop } = await pair();
    const cost =
      (id: string) =>
      (trip: Trip): Trip => ({
        ...trip,
        expenses: [
          ...(trip.expenses ?? []),
          {
            id,
            title: id,
            amount: 100,
            currency: "EUR",
            paidBy: "anna",
            splitAmong: ["anna"],
            date: "2027-05-10",
          },
        ],
      });
    await phone.change(update(), cost("a"));
    await laptop.change(cost("b"));
    expect(await settle(phone, laptop)).toEqual([]);
    expect(
      phone
        .trip()
        .expenses?.map((e) => e.id)
        .sort(),
    ).toEqual(["a", "b"]);
  });
  it("still keeps both versions of a real contradiction", async () => {
    const { phone, laptop } = await pair();
    await phone.change(edit("own", { time: "20:15" }));
    await laptop.change(edit("own", { time: "21:45" }));
    expect(await settle(phone, laptop)).toEqual([sampleTrip.title]);
    const times = [...phone.trips.values()].map(
      (trip) => trip.events.find((e) => e.id === "own")?.time,
    );
    expect(times.sort()).toEqual(["20:15", "21:45"]);
  });
  it("sends the followed plan without repeating the events", async () => {
    const { phone, laptop, server } = await pair();
    const { data } = [...server.rows.values()][0];
    const { followed } = data as { followed: { plan: { events: unknown[] } } };
    expect(followed.plan.events).toEqual(sampleTrip.events.map((e) => e.id));
    expect(laptop.trip().followed).toEqual(phone.trip().followed);
    const { revision } = [...server.rows.values()][0];
    await settle(phone, laptop);
    expect([...server.rows.values()][0].revision).toBe(revision);
  });
});
