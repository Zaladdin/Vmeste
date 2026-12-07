import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import { EMPTY_CITY_DIRECTORY, createCityResolver } from "./cities";
import { buildCityIndex, type PersonOf } from "./city-overview";
import { buildGroupOverview } from "./group-overview";

function event(
  patch: Partial<TripEvent> & Pick<TripEvent, "id" | "kind" | "title">,
): TripEvent {
  return {
    date: "2026-12-10",
    time: "10:00",
    timeZone: "Europe/Berlin",
    location: "",
    details: "",
    memberIds: ["a"],
    ...patch,
  };
}

function trip(id: string, members: string[], events: TripEvent[]): Trip {
  return {
    ...sampleTrip,
    id,
    title: id,
    startDate: "2026-12-09",
    endDate: "2026-12-20",
    members: members.map((m) => ({ id: m, name: m.toUpperCase() })),
    events,
  };
}

const flightAt = (id: string, memberIds: string[], title = "Баку → Munich") =>
  event({
    id,
    kind: "flight",
    title,
    date: "2026-12-10",
    time: "07:00",
    timeZone: "Asia/Baku",
    endLocal: "2026-12-10T10:30",
    endTimeZone: "Europe/Berlin",
    memberIds,
  });

// "a" and "x" are the same person in two trips.
const personOf: PersonOf = (tripId, memberId) =>
  memberId === "x"
    ? { key: "a", name: "A" }
    : { key: memberId, name: memberId.toUpperCase() };

function overview(trips: Trip[]) {
  return buildGroupOverview(
    buildCityIndex(trips, createCityResolver(EMPTY_CITY_DIRECTORY), personOf),
  );
}

describe("travelGroups", () => {
  it("joins separately booked tickets of one departure", () => {
    const result = overview([
      trip(
        "t1",
        ["a", "b"],
        [flightAt("f1", ["a"]), flightAt("f2", ["b"], "Перелёт Баку → MUC")],
      ),
      trip("t2", ["c"], [flightAt("f3", ["c"])]),
    ]);
    expect(result.travel).toHaveLength(1);
    expect(result.travel[0].people.map((p) => p.name)).toEqual(["A", "B", "C"]);
    expect(result.travel[0].tripIds).toEqual(["t1", "t2"]);
    expect(result.travel[0].arriveTime).toBe("10:30");
  });
  it("keeps other departures apart", () => {
    const later = { ...flightAt("f2", ["b"]), time: "09:00" };
    const result = overview([
      trip("t", ["a", "b"], [flightAt("f1", ["a"]), later]),
    ]);
    expect(result.travel.map((g) => g.people.length)).toEqual([1, 1]);
  });
});

describe("stayGroups", () => {
  const stay = (
    id: string,
    memberIds: string[],
    date: string,
    end: string,
    location = "Promenadeplatz 2, München",
  ) =>
    event({
      id,
      kind: "stay",
      title: "Bayerischer Hof",
      location,
      date,
      time: "15:00",
      endLocal: `${end}T11:00`,
      endTimeZone: "Europe/Berlin",
      memberIds,
    });
  it("finds people in the same hotel on the same nights", () => {
    const result = overview([
      trip(
        "t",
        ["a", "b", "c"],
        [
          stay("h1", ["a"], "2026-12-10", "2026-12-13"),
          stay(
            "h2",
            ["b"],
            "2026-12-12",
            "2026-12-14",
            "PROMENADEPLATZ 2,  München",
          ),
          stay(
            "h3",
            ["c"],
            "2026-12-10",
            "2026-12-12",
            "Other street 1, München",
          ),
        ],
      ),
    ]);
    const hof = result.stays.find((g) => g.guests.length === 2)!;
    expect(hof.together).toBe(true);
    expect(hof.guests.map((g) => g.person.name)).toEqual(["A", "B"]);
    expect(result.stays.find((g) => g.guests.length === 1)?.together).toBe(
      false,
    );
  });
  it("does not call back-to-back stays together", () => {
    const result = overview([
      trip(
        "t",
        ["a", "b"],
        [
          stay("h1", ["a"], "2026-12-10", "2026-12-12"),
          stay("h2", ["b"], "2026-12-12", "2026-12-14"),
        ],
      ),
    ]);
    expect(result.stays[0].together).toBe(false);
  });
});

describe("groupConflicts", () => {
  it("flags overlapping activities of one person across trips", () => {
    const result = overview([
      trip(
        "t1",
        ["a"],
        [
          event({
            id: "m1",
            kind: "activity",
            title: "Музей",
            time: "12:00",
            endLocal: "2026-12-10T14:00",
            endTimeZone: "Europe/Berlin",
          }),
        ],
      ),
      trip(
        "t2",
        ["x"],
        [
          event({
            id: "m2",
            kind: "activity",
            title: "Обед",
            time: "13:00",
            memberIds: ["x"],
          }),
        ],
      ),
    ]);
    expect(
      result.conflicts.map((c) => [c.kind, c.person.name, c.eventIds]),
    ).toEqual([["activity-overlap", "A", ["m1", "m2"]]]);
  });
  it("flags an activity in another city than the person is in that day", () => {
    const result = overview([
      trip(
        "t",
        ["a"],
        [
          flightAt("f1", ["a"]),
          event({
            id: "tour",
            kind: "activity",
            title: "Экскурсия",
            location: "Altstadt, Berlin",
            date: "2026-12-11",
          }),
        ],
      ),
    ]);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      kind: "other-city",
      day: "2026-12-11",
    });
    expect(result.conflicts[0].message).toContain("Мюнхен");
  });
  it("flags overlapping moves and two hotels at once, not one ticket in two trips", () => {
    const second = {
      ...flightAt("f2", ["a"], "Munich → Berlin"),
      date: "2026-12-10",
      time: "09:00",
      timeZone: "Europe/Berlin",
      endLocal: "2026-12-10T10:00",
    };
    const result = overview([
      trip(
        "t1",
        ["a"],
        [
          flightAt("f1", ["a"]),
          second,
          event({
            id: "h1",
            kind: "stay",
            title: "Hotel A",
            date: "2026-12-11",
            time: "15:00",
            endLocal: "2026-12-13T11:00",
            endTimeZone: "Europe/Berlin",
          }),
          event({
            id: "h2",
            kind: "stay",
            title: "Hotel B",
            date: "2026-12-12",
            time: "15:00",
            endLocal: "2026-12-14T11:00",
            endTimeZone: "Europe/Berlin",
          }),
        ],
      ),
      trip("t2", ["x"], [flightAt("dup", ["x"])]),
    ]);
    expect(result.conflicts.map((c) => c.kind).sort()).toEqual([
      "double-stay",
      "move-overlap",
    ]);
  });
});
