import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { attachDocuments } from "./attach-documents";
import { linkedEventIds, sampleTrip } from "./model";
import { createAccountStorage } from "./storage";

const pdf = (name: string, body = name) =>
  new File([body], name, { type: "application/pdf" });

async function setup() {
  const storage = createAccountStorage(crypto.randomUUID());
  const trip = await storage.saveTrip({
    ...sampleTrip,
    id: crypto.randomUUID(),
  });
  return { storage, trip };
}

describe("files attached to an event", () => {
  it("are kept with the event and not sent for recognition", async () => {
    const { storage, trip } = await setup();
    await attachDocuments(storage, trip.id, "walk", [pdf("a.pdf")]);
    const [saved] = await storage.listDocuments(trip.id);
    expect(linkedEventIds(saved)).toEqual(["walk"]);
    expect(saved.recognition).toBeUndefined();
  });
  it("are linked, not copied, when the trip has them already", async () => {
    const { storage, trip } = await setup();
    await attachDocuments(storage, trip.id, "walk", [pdf("a.pdf")]);
    await attachDocuments(storage, trip.id, "hotel", [pdf("b.pdf", "a.pdf")]);
    const saved = await storage.listDocuments(trip.id);
    expect(saved).toHaveLength(1);
    expect(linkedEventIds(saved[0]).sort()).toEqual(["hotel", "walk"]);
  });
  it("are saved even when one of them is not suitable", async () => {
    const { storage, trip } = await setup();
    const text = new File(["x"], "notes.txt", { type: "text/plain" });
    await expect(
      attachDocuments(storage, trip.id, "walk", [text, pdf("a.pdf")]),
    ).rejects.toThrow(/notes\.txt/);
    expect(await storage.listDocuments(trip.id)).toHaveLength(1);
  });
});
