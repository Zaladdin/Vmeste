import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import {
  EMPTY_DIRECTORY,
  canUndoMerge,
  deferPair,
  findDuplicates,
  markDifferent,
  mergePairs,
  mergeProfiles,
  parseDirectory,
  profileNames,
  reconcileDirectory,
  repeatedInTrips,
  separateMember,
  undoMerge,
  updateProfile,
  type PeopleDirectory,
} from "./people-directory";

function trip(id: string, members: Trip["members"]): Trip {
  return { ...sampleTrip, id, members, events: [] };
}

const baku = trip("baku", [
  { id: "a1", name: "Mehdi Mammadov" },
  { id: "a2", name: "Anna Ivanova" },
]);
const berlin = trip("berlin", [
  { id: "b1", name: "M. Mammadov" },
  { id: "b2", name: "IVANOVA/ANNA MRS" },
  { id: "b3", name: "Maria Ivanova" },
]);

function counter() {
  let n = 0;
  return () => `p${++n}`;
}

function build(trips: Trip[] = [baku, berlin]): PeopleDirectory {
  return reconcileDirectory(EMPTY_DIRECTORY, trips, 1, counter()).directory;
}

const idOf = (directory: PeopleDirectory, memberId: string) =>
  directory.people.find((p) => p.links.some((l) => l.memberId === memberId))!
    .id;

describe("reconcileDirectory", () => {
  it("creates one profile per unlinked trip member without merging anyone", () => {
    const directory = build();
    expect(directory.people.map((p) => p.name)).toEqual([
      "Mehdi Mammadov",
      "Anna Ivanova",
      "M. Mammadov",
      "IVANOVA/ANNA MRS",
      "Maria Ivanova",
    ]);
  });

  it("is stable when nothing changed", () => {
    const directory = build();
    const again = reconcileDirectory(directory, [baku, berlin], 2, counter());
    expect(again.changed).toBe(false);
    expect(again.directory).toBe(directory);
  });

  it("keeps a person with own data after their trip is deleted", () => {
    const directory = updateProfile(
      build(),
      "p1",
      {
        name: "Mehdi Mammadov",
        aliases: [],
        emails: ["mehdi@example.com"],
        phones: [],
        notes: "",
      },
      2,
    );
    const { directory: next } = reconcileDirectory(directory, [berlin], 3);
    const mehdi = next.people.find((p) => p.id === "p1")!;
    expect(mehdi.links).toEqual([]);
    expect(next.people.some((p) => p.id === "p2")).toBe(false);
  });
});

describe("findDuplicates", () => {
  it("ranks the same full name above initials and skips relatives", () => {
    const candidates = findDuplicates(build(), [baku, berlin]);
    expect(candidates.map((c) => [c.ids, c.level])).toEqual([
      [["p2", "p4"], "high"],
      [["p1", "p3"], "medium"],
    ]);
  });

  it("uses names confirmed on documents as evidence", () => {
    const directory = build([trip("x", [{ id: "me", name: "Я" }]), berlin]);
    expect(
      findDuplicates(directory, [trip("x", [{ id: "me", name: "Я" }]), berlin]),
    ).toEqual([]);
    const withTrips = findDuplicates(
      directory,
      [trip("x", [{ id: "me", name: "Я" }]), berlin],
      [{ tripId: "x", memberId: "me", name: "Maria Ivanova" }],
    );
    expect(withTrips[0]).toMatchObject({ ids: ["p1", "p4"], level: "high" });
  });

  it("hides pairs marked as different and sinks deferred ones", () => {
    let directory = markDifferent(build(), "p2", "p4");
    expect(findDuplicates(directory, [baku, berlin]).map((c) => c.ids)).toEqual(
      [["p1", "p3"]],
    );
    directory = deferPair(build(), "p2", "p4");
    const candidates = findDuplicates(directory, [baku, berlin]);
    expect(candidates.at(-1)).toMatchObject({
      ids: ["p2", "p4"],
      deferred: true,
    });
  });
});

describe("mergeProfiles", () => {
  it("keeps the main ID and moves every link, name and contact to it", () => {
    let directory = build();
    directory = updateProfile(
      directory,
      "p3",
      {
        name: "M. Mammadov",
        aliases: [],
        emails: [],
        phones: ["+994501234567"],
        notes: "Вегетарианец",
      },
      2,
    );
    const merged = mergeProfiles(directory, "p1", ["p3"], 3, "m1");
    const mehdi = merged.people.find((p) => p.id === "p1")!;
    expect(merged.people.some((p) => p.id === "p3")).toBe(false);
    expect(mehdi.links).toEqual([
      { tripId: "baku", memberId: "a1" },
      { tripId: "berlin", memberId: "b1" },
    ]);
    expect(mehdi.aliases).toEqual(["M. Mammadov"]);
    expect(mehdi.phones).toEqual(["+994501234567"]);
    expect(mehdi.notes).toBe("Вегетарианец");
    expect(mehdi.mergedIds).toEqual(["p3"]);
    expect(merged.history[0]).toMatchObject({
      keepId: "p1",
      mergedIds: ["p3"],
    });
    // The next reconcile does not recreate the merged member.
    expect(reconcileDirectory(merged, [baku, berlin], 4).changed).toBe(false);
  });

  it("rejects merging a person with itself", () => {
    expect(() => mergeProfiles(build(), "p1", ["p1"], 2)).toThrow();
  });

  it("reports a trip where one person is now written twice", () => {
    const sameTrip = trip("t", [
      { id: "x", name: "Anna Ivanova" },
      { id: "y", name: "A. Ivanova" },
    ]);
    const merged = mergeProfiles(build([sameTrip]), "p1", ["p2"], 2);
    expect(
      repeatedInTrips(merged.people[0], [sameTrip]).map((t) => t.id),
    ).toEqual(["t"]);
  });
});

describe("mergePairs", () => {
  it("merges connected pairs into one group and keeps the busiest profile", () => {
    const third = trip("third", [{ id: "c1", name: "Mehdi Mammadov" }]);
    let directory = build([baku, berlin, third]);
    directory = mergeProfiles(directory, "p6", ["p3"], 2, "m0");
    const merged = mergePairs(
      directory,
      [
        ["p1", "p6"],
        ["p2", "p4"],
      ],
      3,
      counter(),
    );
    expect(merged.people.map((p) => p.id)).toEqual(["p2", "p5", "p6"]);
    expect(merged.people.find((p) => p.id === "p6")!.links).toHaveLength(3);
    expect(merged.history).toHaveLength(3);
  });
});

describe("undoMerge", () => {
  it("restores both profiles and their links", () => {
    const directory = build();
    const merged = mergeProfiles(directory, "p1", ["p3"], 2, "m1");
    const undone = undoMerge(merged, "m1", 3);
    expect(idOf(undone, "a1")).toBe("p1");
    expect(idOf(undone, "b1")).toBe("p3");
    expect(undone.history).toEqual([]);
    expect(findDuplicates(undone, [baku, berlin])).toHaveLength(2);
  });

  it("refuses when a later merge involved the same person", () => {
    let directory = mergeProfiles(build(), "p1", ["p3"], 2, "m1");
    directory = mergeProfiles(directory, "p1", ["p2"], 3, "m2");
    expect(canUndoMerge(directory, "m1")).toBe(false);
    expect(() => undoMerge(directory, "m1", 4)).toThrow();
    expect(canUndoMerge(directory, "m2")).toBe(true);
  });
});

describe("separateMember", () => {
  it("splits a wrongly merged record out and remembers they differ", () => {
    const merged = mergeProfiles(build(), "p1", ["p3"], 2, "m1");
    const split = separateMember(
      merged,
      "p1",
      { tripId: "berlin", memberId: "b1" },
      "M. Mammadov",
      3,
      "new",
    );
    expect(idOf(split, "b1")).toBe("new");
    expect(
      findDuplicates(split, [baku, berlin]).map((c) => c.ids),
    ).not.toContainEqual(["new", "p1"]);
  });
});

describe("profileNames and parsing", () => {
  it("collects names from profile, aliases and trip members", () => {
    const directory = mergeProfiles(build(), "p1", ["p3"], 2);
    expect(profileNames(directory.people[0], [baku, berlin])).toEqual([
      "Mehdi Mammadov",
      "M. Mammadov",
    ]);
  });

  it("rejects a malformed stored directory instead of guessing", () => {
    expect(parseDirectory(undefined)).toBe(EMPTY_DIRECTORY);
    expect(() => parseDirectory({ version: 2 })).toThrow();
  });

  it("validates edited contacts", () => {
    expect(() =>
      updateProfile(
        build(),
        "p1",
        { name: "X", aliases: [], emails: ["nope"], phones: [], notes: "" },
        2,
      ),
    ).toThrow();
  });
});
