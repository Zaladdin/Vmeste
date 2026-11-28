import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import {
  EMPTY_SYNC_STATE,
  LocalChangedError,
  parseSyncState,
  syncTrips,
  type SyncLocal,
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
