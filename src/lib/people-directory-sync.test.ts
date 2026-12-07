import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import {
  EMPTY_DIRECTORY,
  autoProfileId,
  findDuplicates,
  mergeProfiles,
  reconcileDirectory,
  undoMerge,
  updateProfile,
  type PeopleDirectory,
} from "./people-directory";
import {
  applyBackupPeople,
  mergeDirectories,
  sameDirectory,
  tripPeopleForBackup,
} from "./people-directory-sync";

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

/** What one device builds from the same synced trips. */
const device = (now = 1): PeopleDirectory =>
  reconcileDirectory(EMPTY_DIRECTORY, trips, now).directory;
const settle = (directory: PeopleDirectory) =>
  reconcileDirectory(directory, trips, 99).directory;
const idOf = (directory: PeopleDirectory, memberId: string) =>
  directory.people.find((p) => p.links.some((l) => l.memberId === memberId))
    ?.id;
const mehdi = autoProfileId({ tripId: "baku", memberId: "a1" });
const shortName = autoProfileId({ tripId: "berlin", memberId: "b1" });

describe("autoProfileId", () => {
  it("gives two devices the same profile for the same trip member", () => {
    const first = device(1);
    const second = device(5);
    expect(first.people.map((p) => p.id)).toEqual(
      second.people.map((p) => p.id),
    );
    expect(settle(mergeDirectories(first, second)).people).toHaveLength(3);
  });
});

describe("mergeDirectories", () => {
  it("keeps a merge made on another device and does not revive the merged profile", () => {
    const here = device();
    const there = mergeProfiles(device(), mehdi, [shortName], 10, "m1");
    const result = settle(mergeDirectories(here, there));
    expect(result.people).toHaveLength(2);
    expect(idOf(result, "b1")).toBe(mehdi);
    expect(result.history.map((r) => r.id)).toEqual(["m1"]);
    expect(findDuplicates(result, trips)).toEqual([]);
  });

  it("keeps one profile with its data when two devices merge the same pair in opposite directions", () => {
    const withNotes = updateProfile(
      device(),
      mehdi,
      {
        name: "Mehdi Mammadov",
        aliases: [],
        emails: ["mehdi@example.com"],
        phones: [],
        notes: "Окно",
      },
      5,
    );
    const one = mergeProfiles(withNotes, mehdi, [shortName], 10, "m1");
    const two = mergeProfiles(withNotes, shortName, [mehdi], 11, "m2");
    for (const [a, b] of [
      [one, two],
      [two, one],
    ]) {
      const result = settle(mergeDirectories(a, b));
      expect(result.people).toHaveLength(2);
      const kept = result.people.find((p) => p.id === shortName)!;
      expect(kept.links).toHaveLength(2);
      expect(kept.emails).toEqual(["mehdi@example.com"]);
      expect(kept.notes).toBe("Окно");
    }
  });

  it("keeps a merged profile edited later on another device for review instead of losing the edit", () => {
    const merged = mergeProfiles(device(), mehdi, [shortName], 10, "m1");
    const edited = updateProfile(
      device(),
      shortName,
      {
        name: "M. Mammadov",
        aliases: [],
        emails: [],
        phones: [],
        notes: "Новая заметка",
      },
      20,
    );
    const result = settle(mergeDirectories(merged, edited));
    expect(result.people.find((p) => p.id === shortName)?.notes).toBe(
      "Новая заметка",
    );
    expect(idOf(result, "a1")).toBe(mehdi);
  });

  it("applies an undo made on another device", () => {
    const merged = mergeProfiles(device(), mehdi, [shortName], 10, "m1");
    const undone = undoMerge(merged, "m1", 20);
    const result = settle(mergeDirectories(merged, undone));
    expect(result.people).toHaveLength(3);
    expect(idOf(result, "b1")).toBe(shortName);
    expect(result.history).toEqual([]);
  });

  it("takes the later edit of a profile edited on both devices", () => {
    const edit = (notes: string, now: number) =>
      updateProfile(
        device(),
        mehdi,
        {
          name: "Mehdi Mammadov",
          aliases: [],
          emails: [],
          phones: [],
          notes,
        },
        now,
      );
    const result = mergeDirectories(edit("старое", 10), edit("новое", 20));
    expect(result.people.find((p) => p.id === mehdi)?.notes).toBe("новое");
    expect(
      mergeDirectories(edit("новое", 20), edit("старое", 10)).people.find(
        (p) => p.id === mehdi,
      )?.notes,
    ).toBe("новое");
  });

  it("keeps decisions from both devices; 'different' beats 'later'", () => {
    const here = {
      ...device(),
      deferred: [[mehdi, shortName]] as [string, string][],
    };
    const there = {
      ...device(),
      separate: [[mehdi, shortName]] as [string, string][],
    };
    const result = mergeDirectories(here, there);
    expect(result.separate).toEqual([[mehdi, shortName]]);
    expect(result.deferred).toEqual([]);
  });

  it("is the same whichever copy is local", () => {
    const a = mergeProfiles(device(), mehdi, [shortName], 10, "m1");
    const b = updateProfile(
      device(),
      autoProfileId({ tripId: "baku", memberId: "a2" }),
      {
        name: "Anna",
        aliases: [],
        emails: [],
        phones: ["+994501112233"],
        notes: "",
      },
      12,
    );
    expect(
      sameDirectory(
        settle(mergeDirectories(a, b)),
        settle(mergeDirectories(b, a)),
      ),
    ).toBe(true);
  });
});

describe("backup people", () => {
  it("restores names, contacts and notes onto the restored members only", () => {
    const source = updateProfile(
      device(),
      mehdi,
      {
        name: "Mehdi Mammadov",
        aliases: ["MAMMADOV MEHDI"],
        emails: ["mehdi@example.com"],
        phones: [],
        notes: "Окно",
      },
      5,
    );
    const saved = tripPeopleForBackup(source, "baku");
    expect(saved).toHaveLength(2);
    const restoredTrip: Trip = { ...trips[0], id: "copy" };
    const restored = reconcileDirectory(
      source,
      [...trips, restoredTrip],
      6,
    ).directory;
    const applied = applyBackupPeople(restored, "copy", saved, 7);
    const copy = applied.people.find(
      (p) => p.links[0]?.tripId === "copy" && p.links[0].memberId === "a1",
    )!;
    expect(copy.emails).toEqual(["mehdi@example.com"]);
    expect(copy.notes).toBe("Окно");
    // The restored copy is offered as a duplicate, never merged silently.
    expect(
      findDuplicates(applied, [...trips, restoredTrip]).some(
        (c) => c.ids.includes(copy.id) && c.ids.includes(mehdi),
      ),
    ).toBe(true);
  });

  it("skips invalid saved contacts instead of failing the restore", () => {
    const applied = applyBackupPeople(
      device(),
      "baku",
      [
        {
          memberId: "a1",
          name: "X",
          aliases: [],
          emails: ["not-an-email"],
          phones: [],
          notes: "",
        },
      ],
      2,
    );
    expect(applied.people.find((p) => p.id === mehdi)?.emails).toEqual([]);
  });
});
