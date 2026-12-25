import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleTrip, type StoredDocument, type Trip } from "./model";
import { createAccountStorage } from "./storage";
import { TRASH_DAYS } from "./trip-trash";

const DAY_MS = 86_400_000;
const open = () => createAccountStorage(crypto.randomUUID());

async function withTrip(storage: ReturnType<typeof open>) {
  const trip: Trip = await storage.saveTrip({
    ...sampleTrip,
    id: crypto.randomUUID(),
  });
  const document: StoredDocument = {
    id: crypto.randomUUID(),
    tripId: trip.id,
    eventId: trip.events[0].id,
    name: "ticket.pdf",
    type: "application/pdf",
    size: 3,
    blob: new Blob(["pdf"], { type: "application/pdf" }),
  };
  await storage.saveDocument(document);
  return { trip, document };
}

afterEach(() => vi.restoreAllMocks());

describe("linking a document to a hand-made event", () => {
  it("adds the event and refuses one that is not in the trip", async () => {
    const storage = open();
    const { trip, document } = await withTrip(storage);
    await storage.linkDocument(document.id, trip.events[1].id);
    expect((await storage.getDocument(document.id))?.eventIds).toEqual([
      trip.events[0].id,
      trip.events[1].id,
    ]);
    await expect(storage.linkDocument(document.id, "gone")).rejects.toThrow(
      /не найдены/,
    );
  });
});

describe("recently deleted trips", () => {
  it("brings a deleted trip back with its files under a new id", async () => {
    const storage = open();
    const { trip, document } = await withTrip(storage);
    await storage.removeTrip(trip.id);
    expect(await storage.loadTrips()).toEqual([]);
    expect(await storage.getDocument(document.id)).toBeUndefined();
    const [entry] = await storage.listTrash();
    expect(entry).toMatchObject({ title: trip.title, documents: 1 });

    const restored = await storage.restoreFromTrash(entry.key);

    // The old id is marked deleted on the server, so sync needs a new one.
    expect(restored.id).not.toBe(trip.id);
    expect(restored.events).toEqual(trip.events);
    const [file] = await storage.listDocuments(restored.id);
    expect(file.eventId).toBe(trip.events[0].id);
    expect(await file.blob.text()).toBe("pdf");
    expect(await storage.listTrash()).toEqual([]);
  });

  it("keeps trips that another device deleted", async () => {
    const storage = open();
    const { trip } = await withTrip(storage);
    await storage.removeTripIfUnchanged(trip.id, trip.revision ?? 0);
    expect(await storage.listTrash()).toHaveLength(1);
  });

  it("keeps the person's contacts and own choices with the restored trip", async () => {
    const storage = open();
    const { trip } = await withTrip(storage);
    const memberId = trip.members[0].id;
    await storage.setSelfChoice(trip.id, { memberId, onlyMine: true });
    const { directory } = await storage.loadPeopleDirectory();
    await storage.changePeopleDirectory(directory.revision, (current) => ({
      ...current,
      people: current.people.map((person) =>
        person.links.some((link) => link.memberId === memberId)
          ? { ...person, notes: "Паспорт до 2030" }
          : person,
      ),
    }));
    await storage.removeTrip(trip.id);
    await storage.loadPeopleDirectory();
    const [entry] = await storage.listTrash();
    const restored = await storage.restoreFromTrash(entry.key);

    const { directory: after } = await storage.loadPeopleDirectory();
    const owner = after.people.filter((person) =>
      person.links.some((link) => link.memberId === memberId),
    );
    expect(owner).toHaveLength(1);
    expect(owner[0].notes).toBe("Паспорт до 2030");
    expect(await storage.getSelfChoice(restored.id)).toMatchObject({
      memberId,
      onlyMine: true,
    });
  });

  it("does not leave a restored document waiting for a lost job", async () => {
    const storage = open();
    const { trip, document } = await withTrip(storage);
    const { attemptId } = await storage.beginRecognition(document.id);
    await storage.queueCloudRecognition(
      document.id,
      attemptId,
      crypto.randomUUID(),
      crypto.randomUUID(),
    );
    await storage.removeTrip(trip.id);
    const [entry] = await storage.listTrash();
    const restored = await storage.restoreFromTrash(entry.key);
    const [file] = await storage.listDocuments(restored.id);
    expect(file.recognition?.status).toBe("failed");
    expect(file.recognition?.cloudJobId).toBeUndefined();
  });

  it("can be emptied by hand and forgets trips after the term", async () => {
    const storage = open();
    const { trip } = await withTrip(storage);
    await storage.removeTrip(trip.id);
    const [entry] = await storage.listTrash();
    await storage.deleteFromTrash(entry.key);
    expect(await storage.listTrash()).toEqual([]);
    await expect(storage.restoreFromTrash(entry.key)).rejects.toThrow(
      /не найдена/,
    );

    const second = await withTrip(storage);
    await storage.removeTrip(second.trip.id);
    const [old] = await storage.listTrash();
    vi.spyOn(Date, "now").mockReturnValue(
      old.deletedAt + TRASH_DAYS * DAY_MS + 1,
    );
    expect(await storage.listTrash()).toEqual([]);
    await storage.initializeTrips();
    vi.restoreAllMocks();
    expect(await storage.listTrash()).toEqual([]);
  });
});
