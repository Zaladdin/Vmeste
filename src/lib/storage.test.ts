import "fake-indexeddb/auto";
import { afterEach, describe, it, expect, vi } from "vitest";
import { createAccountStorage, TripConflictError } from "./storage";
const {
  saveTrip,
  loadTrips,
  removeTrip,
  saveDocument,
  listDocuments,
  getDocument,
  removeDocument,
  removeEvent,
  initializeTrips,
} = createAccountStorage("11111111-1111-4111-8111-111111111111");
import { sampleTrip } from "./model";

describe("local repository", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const trip of await loadTrips()) await removeTrip(trip.id);
  });

  it("persists trips and document blobs then deletes related documents", async () => {
    const trip = { ...sampleTrip, id: crypto.randomUUID() };
    await saveTrip(trip);
    expect((await loadTrips()).find((t) => t.id === trip.id)?.title).toBe(
      trip.title,
    );
    const file = {
      id: crypto.randomUUID(),
      tripId: trip.id,
      eventId: trip.events[0].id,
      name: "ticket.pdf",
      type: "application/pdf",
      size: 3,
      blob: new Blob(["pdf"], { type: "application/pdf" }),
    };
    await saveDocument(file);
    expect((await listDocuments(trip.id))[0].name).toBe("ticket.pdf");
    expect(await (await getDocument(file.id))?.blob.text()).toBe("pdf");
    await removeDocument(file.id);
    expect(await listDocuments(trip.id)).toEqual([]);
    await saveDocument(file);
    await removeTrip(trip.id);
    expect((await loadTrips()).some((t) => t.id === trip.id)).toBe(false);
    expect(await listDocuments(trip.id)).toEqual([]);
  });

  it("rejects a save based on an outdated copy instead of overwriting newer edits", async () => {
    const original = await saveTrip({ ...sampleTrip, id: crypto.randomUUID() });
    expect(original.revision).toBe(1);
    const fromOtherTab = await saveTrip({
      ...original,
      title: "Из другой вкладки",
    });
    expect(fromOtherTab.revision).toBe(2);
    await expect(
      saveTrip({ ...original, title: "Устаревшая правка" }),
    ).rejects.toThrow(TripConflictError);
    expect((await loadTrips()).find((t) => t.id === original.id)?.title).toBe(
      "Из другой вкладки",
    );
    const removed = await removeEvent(fromOtherTab, fromOtherTab.events[0].id);
    expect(removed.revision).toBe(3);
    await expect(saveTrip(fromOtherTab)).rejects.toThrow(TripConflictError);
  });

  it("starts with an empty account and does not recreate deleted trips", async () => {
    expect(await initializeTrips()).toEqual([]);
    await saveTrip(sampleTrip);
    await removeTrip(sampleTrip.id);
    expect(await initializeTrips()).toEqual([]);
  });

  it("rejects invalid trips before writing", async () => {
    const trip = {
      ...sampleTrip,
      id: crypto.randomUUID(),
      endDate: "2027-05-01",
    };
    await expect(saveTrip(trip)).rejects.toThrow();
    expect((await loadTrips()).some((saved) => saved.id === trip.id)).toBe(
      false,
    );
  });

  it("does not save documents with missing trip or event references", async () => {
    const trip = { ...sampleTrip, id: crypto.randomUUID() };
    const file = {
      id: crypto.randomUUID(),
      tripId: trip.id,
      name: "ticket.pdf",
      type: "application/pdf",
      size: 3,
      blob: new Blob(["pdf"], { type: "application/pdf" }),
    };
    await expect(saveDocument(file)).rejects.toThrow("не найдены");
    await saveTrip(trip);
    await expect(
      saveDocument({ ...file, eventId: "missing-event" }),
    ).rejects.toThrow("не найдены");
    expect(await listDocuments(trip.id)).toEqual([]);
  });

  it("rejects unsupported or mismatched file metadata", async () => {
    const trip = { ...sampleTrip, id: crypto.randomUUID() };
    await saveTrip(trip);
    const file = {
      id: crypto.randomUUID(),
      tripId: trip.id,
      name: "ticket.pdf",
      type: "application/pdf",
      size: 3,
      blob: new Blob(["pdf"], { type: "application/pdf" }),
    };
    await expect(saveDocument({ ...file, type: "text/html" })).rejects.toThrow(
      "Поддерживаются",
    );
    await expect(saveDocument({ ...file, size: 1 })).rejects.toThrow(
      "не соответствует",
    );
    expect(await listDocuments(trip.id)).toEqual([]);
  });

  it("atomically unlinks documents when removing an event and preserves newer trip edits", async () => {
    const stale = { ...sampleTrip, id: crypto.randomUUID() };
    const current = { ...stale, title: "Обновлённый план" };
    await saveTrip(current);
    const file = {
      id: crypto.randomUUID(),
      tripId: current.id,
      eventId: current.events[0].id,
      name: "ticket.pdf",
      type: "application/pdf",
      size: 3,
      blob: new Blob(["pdf"], { type: "application/pdf" }),
    };
    await saveDocument(file);
    const updated = await removeEvent(stale, file.eventId);
    expect(updated.title).toBe(current.title);
    expect(updated.events.some((event) => event.id === file.eventId)).toBe(
      false,
    );
    const document = await getDocument(file.id);
    expect(document).not.toHaveProperty("eventId");
    expect(await document?.blob.text()).toBe("pdf");
    expect((await loadTrips()).find((trip) => trip.id === current.id)).toEqual(
      updated,
    );
  });

  it("rejects when an IndexedDB transaction aborts without committing partial changes", async () => {
    const trip = { ...sampleTrip, id: crypto.randomUUID() };
    await saveTrip(trip);
    const originalPut = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      const request =
        key === undefined
          ? originalPut.call(this, value)
          : originalPut.call(this, value, key);
      this.transaction.abort();
      return request;
    });
    await expect(
      saveTrip({ ...trip, title: "Не должно сохраниться" }),
    ).rejects.toThrow();
    expect(
      (await loadTrips()).find((saved) => saved.id === trip.id)?.title,
    ).toBe(trip.title);
  });

  it("rejects event deletion for a missing trip", async () => {
    await expect(
      removeEvent(
        { ...sampleTrip, id: crypto.randomUUID() },
        sampleTrip.events[0].id,
      ),
    ).rejects.toThrow("Поездка не найдена");
    expect(await getDocument("missing-document")).toBeUndefined();
  });
});

describe("remembered map points", () => {
  it("remembers points per account and keeps the latest choice", async () => {
    const own = createAccountStorage("22222222-2222-4222-8222-222222222222");
    const other = createAccountStorage("33333333-3333-4333-8333-333333333333");
    await own.rememberPlace("hotel", { lat: 1, lon: 2, label: "A" });
    await own.rememberPlace("hotel", { lat: 3, lon: 4, label: "B" });
    expect(await own.loadRememberedPlaces()).toEqual({
      hotel: { lat: 3, lon: 4, label: "B" },
    });
    expect(await other.loadRememberedPlaces()).toBeUndefined();
  });
});

describe("who am I per trip", () => {
  it("saves the choice per trip and account", async () => {
    const own = createAccountStorage("44444444-4444-4444-8444-444444444444");
    const other = createAccountStorage("55555555-5555-4555-8555-555555555555");
    expect(await own.getSelfChoice("trip-a")).toEqual({ onlyMine: false });
    await own.setSelfChoice("trip-a", { memberId: "anna", onlyMine: true });
    await own.setSelfChoice("trip-b", { memberId: "me", onlyMine: false });
    expect(await own.getSelfChoice("trip-a")).toEqual({
      memberId: "anna",
      onlyMine: true,
    });
    expect(await other.getSelfChoice("trip-a")).toEqual({ onlyMine: false });
  });
});

describe("backup info per trip", () => {
  it("merges updates and keeps trips apart", async () => {
    const own = createAccountStorage("66666666-6666-4666-8666-666666666666");
    expect(await own.getBackupInfo("trip-a")).toEqual({});
    await own.updateBackupInfo("trip-a", { at: 100, revision: 3 });
    await own.updateBackupInfo("trip-a", { snoozedUntil: 500 });
    expect(await own.getBackupInfo("trip-a")).toEqual({
      at: 100,
      revision: 3,
      snoozedUntil: 500,
    });
    expect(await own.getBackupInfo("trip-b")).toEqual({});
  });
});
