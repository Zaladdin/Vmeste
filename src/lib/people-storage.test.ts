import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createAccountStorage } from "./storage";
import { sampleTrip, type Trip } from "./model";
import { mergeProfiles, updateProfile } from "./people-directory";

function trip(members: Trip["members"]): Trip {
  return { ...sampleTrip, id: crypto.randomUUID(), members, events: [] };
}

async function fixture() {
  const storage = createAccountStorage(crypto.randomUUID());
  const first = await storage.saveTrip(
    trip([
      { id: "a", name: "Mehdi Mammadov" },
      { id: "b", name: "Anna Ivanova" },
    ]),
  );
  const second = await storage.saveTrip(
    trip([{ id: "c", name: "M. Mammadov" }]),
  );
  return { storage, first, second };
}

const profileOf = (
  people: { id: string; links: { memberId: string }[] }[],
  memberId: string,
) => people.find((p) => p.links.some((l) => l.memberId === memberId))!;

describe("people directory storage", () => {
  it("creates profiles for all trips once and keeps them stable", async () => {
    const { storage } = await fixture();
    const loaded = await storage.loadPeopleDirectory();
    expect(loaded.directory.people).toHaveLength(3);
    expect(loaded.trips).toHaveLength(2);
    const again = await storage.loadPeopleDirectory();
    expect(again.directory.revision).toBe(loaded.directory.revision);
    expect(again.directory.people.map((p) => p.id)).toEqual(
      loaded.directory.people.map((p) => p.id),
    );
  });

  it("merges across trips and rejects a change based on a stale copy", async () => {
    const { storage } = await fixture();
    const { directory } = await storage.loadPeopleDirectory();
    const keep = profileOf(directory.people, "a").id;
    const merge = profileOf(directory.people, "c").id;
    const saved = await storage.changePeopleDirectory(directory.revision, (d) =>
      mergeProfiles(d, keep, [merge], Date.now()),
    );
    expect(saved.people).toHaveLength(2);
    expect(profileOf(saved.people, "c").id).toBe(keep);
    await expect(
      storage.changePeopleDirectory(directory.revision, (d) => d),
    ).rejects.toThrow("другой вкладке");
    const reloaded = await storage.loadPeopleDirectory();
    expect(reloaded.directory.people).toHaveLength(2);
  });

  it("keeps the person when one of their trips is deleted", async () => {
    const { storage, second } = await fixture();
    const { directory } = await storage.loadPeopleDirectory();
    const keep = profileOf(directory.people, "a").id;
    const merge = profileOf(directory.people, "c").id;
    await storage.changePeopleDirectory(directory.revision, (d) =>
      mergeProfiles(d, keep, [merge], Date.now()),
    );
    await storage.removeTrip(second.id);
    const after = await storage.loadPeopleDirectory();
    const mehdi = after.directory.people.find((p) => p.id === keep)!;
    expect(mehdi.links).toEqual([
      { tripId: expect.any(String), memberId: "a" },
    ]);
    expect(mehdi.mergedIds).toEqual([merge]);
  });

  it("does not save an invalid edit", async () => {
    const { storage } = await fixture();
    const { directory } = await storage.loadPeopleDirectory();
    await expect(
      storage.changePeopleDirectory(directory.revision, (d) =>
        updateProfile(
          d,
          d.people[0].id,
          { name: "", aliases: [], emails: [], phones: [], notes: "" },
          Date.now(),
        ),
      ),
    ).rejects.toThrow();
    const after = await storage.loadPeopleDirectory();
    expect(after.directory.revision).toBe(directory.revision);
  });

  it("collects names confirmed on documents", async () => {
    const { storage, first } = await fixture();
    const blob = new Blob([new Uint8Array([1, 2, 3])], {
      type: "application/pdf",
    });
    await storage.saveDocument({
      id: crypto.randomUUID(),
      tripId: first.id,
      name: "ticket.pdf",
      type: blob.type,
      size: blob.size,
      blob,
      people: [{ name: "MAMMADOV/MEHDI MR", memberId: "a" }],
    });
    const { documentNames } = await storage.loadPeopleDirectory();
    expect(documentNames).toEqual([
      { tripId: first.id, memberId: "a", name: "MAMMADOV/MEHDI MR" },
    ]);
  });
});
