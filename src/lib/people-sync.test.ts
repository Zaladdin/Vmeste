import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createAccountStorage, type AccountStorage } from "./storage";
import { sampleTrip, type Trip } from "./model";
import {
  autoProfileId,
  mergeProfiles,
  updateProfile,
} from "./people-directory";
import {
  EMPTY_PEOPLE_SYNC,
  syncPeople,
  type PeopleRemote,
  type PeopleSyncState,
} from "./people-sync";
import { SyncConflictError } from "./sync-client";

const trips: Trip[] = [
  {
    ...sampleTrip,
    id: "baku",
    members: [
      { id: "a1", name: "Mehdi Mammadov" },
      { id: "a2", name: "Anna Ivanova" },
    ],
    events: [],
  },
  {
    ...sampleTrip,
    id: "berlin",
    members: [{ id: "b1", name: "M. Mammadov" }],
    events: [],
  },
];
const mehdi = autoProfileId({ tripId: "baku", memberId: "a1" });
const shortName = autoProfileId({ tripId: "berlin", memberId: "b1" });

function cloud() {
  let row: { data: unknown; revision: number } | null = null;
  let pushes = 0;
  const remote: PeopleRemote = {
    async get() {
      return row && structuredClone(row);
    },
    async push(data, base) {
      if ((row?.revision ?? 0) !== base) throw new SyncConflictError();
      pushes++;
      row = { data: structuredClone(data), revision: base + 1 };
      return base + 1;
    },
  };
  return { remote, pushes: () => pushes, row: () => row };
}

/** One device: its own browser storage with the same synced trips. */
async function deviceWith(remote: PeopleRemote) {
  const storage = createAccountStorage(crypto.randomUUID());
  for (const trip of trips) await storage.saveTrip(trip);
  let state: PeopleSyncState = EMPTY_PEOPLE_SYNC;
  const local = {
    load: async () => (await storage.loadPeopleDirectory()).directory,
    apply: storage.applyRemotePeople,
  };
  return {
    storage,
    sync: async () => {
      const result = await syncPeople(local, remote, state);
      state = result.state;
      return result;
    },
    change: async (
      apply: Parameters<AccountStorage["changePeopleDirectory"]>[1],
    ) => {
      const { directory } = await storage.loadPeopleDirectory();
      return storage.changePeopleDirectory(directory.revision, apply);
    },
    people: async () => (await storage.loadPeopleDirectory()).directory.people,
  };
}

describe("syncPeople", () => {
  it("uploads the first copy and then stays quiet when nothing changed", async () => {
    const server = cloud();
    const phone = await deviceWith(server.remote);
    await phone.sync();
    expect(server.pushes()).toBe(1);
    await phone.sync();
    expect(server.pushes()).toBe(1);
  });

  it("brings a merge and contacts from one device to another", async () => {
    const server = cloud();
    const laptop = await deviceWith(server.remote);
    const phone = await deviceWith(server.remote);
    await laptop.sync();
    await phone.sync();
    await laptop.change((d) =>
      mergeProfiles(d, mehdi, [shortName], Date.now()),
    );
    await laptop.sync();
    const result = await phone.sync();
    expect(result.changed).toBe(true);
    const people = await phone.people();
    expect(people).toHaveLength(2);
    expect(people.find((p) => p.id === mehdi)?.links).toHaveLength(2);
  });

  it("keeps edits made on both devices before they synced", async () => {
    const server = cloud();
    const laptop = await deviceWith(server.remote);
    const phone = await deviceWith(server.remote);
    await laptop.sync();
    await phone.sync();
    const anna = autoProfileId({ tripId: "baku", memberId: "a2" });
    await laptop.change((d) =>
      mergeProfiles(d, mehdi, [shortName], Date.now()),
    );
    await phone.change((d) =>
      updateProfile(
        d,
        anna,
        {
          name: "Anna Ivanova",
          aliases: [],
          emails: ["anna@example.com"],
          phones: [],
          notes: "",
        },
        Date.now(),
      ),
    );
    await laptop.sync();
    await phone.sync(); // merges the laptop's change, then uploads both
    await laptop.sync();
    for (const device of [laptop, phone]) {
      const people = await device.people();
      expect(people).toHaveLength(2);
      expect(people.find((p) => p.id === anna)?.emails).toEqual([
        "anna@example.com",
      ]);
    }
  });

  it("does not overwrite a newer cloud format", async () => {
    const server = cloud();
    await server.remote.push({ version: 2, people: [] }, 0);
    const phone = await deviceWith(server.remote);
    await expect(phone.sync()).rejects.toThrow("более новой версией");
    expect(server.row()?.revision).toBe(1);
  });
});
