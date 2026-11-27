import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import { onlyMyEvents, parseSelfChoice, selfMember } from "./my-events";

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
