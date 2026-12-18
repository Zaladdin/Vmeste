import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import {
  eventsForMember,
  onlyMyEvents,
  parseSelfChoice,
  selfMember,
  setMemberEvents,
} from "./my-events";

const base = sampleTrip.events[0];
const event = (id: string, memberIds: string[]): TripEvent => ({
  ...base,
  id,
  memberIds,
});
const trip: Trip = {
  ...sampleTrip,
  members: [
    { id: "me", name: "Вы" },
    { id: "anna", name: "Анна" },
  ],
  events: [
    event("mine", ["me"]),
    event("both", ["me", "anna"]),
    event("annas", ["anna"]),
    event("shared", []),
  ],
};

describe("only my events", () => {
  it("keeps my events and shared ones, hides other people's", () => {
    expect(onlyMyEvents(trip, "me").events.map((e) => e.id)).toEqual([
      "mine",
      "both",
      "shared",
    ]);
    expect(onlyMyEvents(trip, "anna").events.map((e) => e.id)).toEqual([
      "both",
      "annas",
      "shared",
    ]);
  });
  it("does not change the trip itself", () => {
    onlyMyEvents(trip, "me");
    expect(trip.events).toHaveLength(4);
  });
});

describe("a person's events", () => {
  it("lists the person's own events and the shared ones", () => {
    expect(eventsForMember(trip, "me").map((e) => e.id)).toEqual([
      "mine",
      "both",
      "shared",
    ]);
  });
  it("counts events with nobody marked for a lone traveller", () => {
    const solo = {
      ...trip,
      members: [{ id: "me", name: "Вы" }],
      events: [event("flight", [])],
    };
    expect(eventsForMember(solo, "me").map((e) => e.id)).toEqual(["flight"]);
  });
});

describe("who am I", () => {
  it("uses the saved person while it exists", () => {
    expect(selfMember(trip, "anna")).toBe("anna");
  });
  it("falls back to the default «Вы» participant", () => {
    expect(selfMember(trip)).toBe("me");
    expect(selfMember(trip, "deleted")).toBe("me");
  });
  it("is unknown when nobody is marked and there is no «Вы»", () => {
    const others = { ...trip, members: [{ id: "anna", name: "Анна" }] };
    expect(selfMember(others)).toBeUndefined();
  });
  it("reads only well-formed saved choices", () => {
    expect(parseSelfChoice({ memberId: "anna", onlyMine: true })).toEqual({
      memberId: "anna",
      onlyMine: true,
    });
    expect(parseSelfChoice({ memberId: 5, onlyMine: "yes" })).toEqual({
      onlyMine: false,
    });
    expect(parseSelfChoice(undefined)).toEqual({ onlyMine: false });
  });
});

describe("set a person's events", () => {
  const ids = (next: Trip, id: string) =>
    next.events.find((item) => item.id === id)?.memberIds;
  it("adds and removes the person in events with participants", () => {
    const next = setMemberEvents(trip, "anna", ["mine"]);
    expect(ids(next, "mine")).toEqual(["me", "anna"]);
    expect(ids(next, "both")).toEqual(["me"]);
  });
  it("leaves shared events alone", () => {
    expect(ids(setMemberEvents(trip, "anna", []), "shared")).toEqual([]);
  });
  it("never turns an event into a shared one by removing its last person", () => {
    expect(ids(setMemberEvents(trip, "anna", []), "annas")).toEqual(["anna"]);
  });
  it("does not change the trip it was given", () => {
    setMemberEvents(trip, "anna", ["mine"]);
    expect(ids(trip, "mine")).toEqual(["me"]);
  });
});
