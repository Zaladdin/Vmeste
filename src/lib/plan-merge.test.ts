import { describe, expect, it } from "vitest";
import {
  exportTrip,
  parseTrip,
  sampleTrip,
  type Trip,
  type TripEvent,
} from "./model";
import { followPlan, mergePlan, presumedBase } from "./plan-merge";

const base: Trip = parseTrip({ ...sampleTrip, expenses: undefined });
const edit = (trip: Trip, id: string, patch: Partial<TripEvent>): Trip => ({
  ...trip,
  events: trip.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
});
const without = (trip: Trip, id: string): Trip => ({
  ...trip,
  events: trip.events.filter((event) => event.id !== id),
});
const add = (trip: Trip, patch: Partial<TripEvent>): Trip => ({
  ...trip,
  events: [...trip.events, { ...trip.events[2], id: "own", ...patch }],
});
const event = (trip: Trip, id: string) => trip.events.find((e) => e.id === id);

describe("bringing the organizer's plan into a friend's copy", () => {
  it("takes the whole new plan when the copy was not edited", () => {
    const mine = { ...base, id: "copy", revision: 4 };
    const theirs = without(edit(base, "walk", { time: "19:00" }), "hotel");
    expect(mergePlan(base, mine, theirs)).toEqual({
      ...theirs,
      id: "copy",
      revision: 4,
    });
  });
  it("keeps the friend's events, notes and removals", () => {
    const mine = without(
      add(edit(base, "walk", { details: "Взять зонт" }), { title: "Мой ужин" }),
      "hotel",
    );
    const theirs = edit(base, "walk", { time: "19:00" });
    const merged = mergePlan(base, mine, theirs);
    expect(event(merged, "walk")).toMatchObject({
      time: "19:00",
      details: "Взять зонт",
    });
    expect(event(merged, "own")?.title).toBe("Мой ужин");
    expect(event(merged, "hotel")).toBeUndefined();
  });
  it("trusts the organizer's schedule as a whole when both changed it", () => {
    const mine = edit(base, "flight-out", { endLocal: "2027-05-10T12:00" });
    const theirs = edit(base, "flight-out", {
      time: "20:00",
      endLocal: "2027-05-10T22:10",
    });
    expect(event(mergePlan(base, mine, theirs), "flight-out")).toMatchObject({
      time: "20:00",
      endLocal: "2027-05-10T22:10",
    });
  });
  it("does not carry over an end time the organizer removed", () => {
    const theirs = edit(base, "hotel", {
      endLocal: undefined,
      endTimeZone: undefined,
    });
    expect(event(mergePlan(base, base, theirs), "hotel")?.endLocal).toBe(
      undefined,
    );
  });
  it("keeps an edited event the organizer removed", () => {
    const mine = edit(base, "walk", { details: "Бронь на моё имя" });
    const merged = mergePlan(base, mine, without(base, "walk"));
    expect(event(merged, "walk")?.details).toBe("Бронь на моё имя");
  });
  it("keeps the trip valid when the dates or people were cut", () => {
    const mine: Trip = add(base, { date: "2027-05-15", memberIds: ["anna"] });
    const theirs: Trip = {
      ...base,
      endDate: "2027-05-12",
      members: [base.members[0]],
      events: base.events
        .filter((e) => e.date <= "2027-05-12")
        .map((e) => ({ ...e, memberIds: ["me"] })),
    };
    const merged = mergePlan(base, mine, theirs);
    expect(merged.endDate).toBe("2027-05-15");
    expect(merged.members.map((m) => m.id)).toEqual(["me", "anna"]);
  });
  it("keeps a removed person who is in the friend's expenses", () => {
    const taxi = {
      id: "x",
      title: "Такси",
      amount: 1000,
      currency: "EUR",
      date: "2027-05-10",
      paidBy: "anna",
      splitAmong: ["me", "anna"],
    };
    const mine: Trip = { ...base, expenses: [taxi] };
    const theirs: Trip = {
      ...base,
      members: [base.members[0]],
      events: base.events.map((e) => ({ ...e, memberIds: ["me"] })),
    };
    const merged = mergePlan(base, mine, theirs);
    expect(merged.expenses).toEqual([taxi]);
    expect(merged.members.map((m) => m.id)).toContain("anna");
  });
  it("keeps people both sides added to an event", () => {
    const people = (trip: Trip, id: string): Trip => ({
      ...edit(trip, "walk", { memberIds: ["me", "anna", id] }),
      members: [...trip.members, { id, name: id }],
    });
    const from = edit(base, "walk", { memberIds: ["me", "anna"] });
    const merged = mergePlan(from, people(from, "kolya"), people(from, "petr"));
    expect(event(merged, "walk")?.memberIds).toEqual([
      "me",
      "anna",
      "petr",
      "kolya",
    ]);
  });
  it("drops a cancelled event when only its people were changed", () => {
    const mine = edit(base, "walk", { memberIds: ["anna"] });
    const merged = mergePlan(base, mine, without(base, "walk"));
    expect(event(merged, "walk")).toBeUndefined();
  });
  it("never combines a start and an end from different versions", () => {
    const empty = { ...base, events: [] };
    const mine = { ...empty, startDate: "2027-05-14" };
    const theirs = { ...empty, endDate: "2027-05-12" };
    expect(mergePlan(empty, mine, theirs)).toMatchObject({
      startDate: "2027-05-10",
      endDate: "2027-05-12",
    });
  });
  it("names the own event that no longer fits the trip", () => {
    const later = (trip: Trip): Trip => ({
      ...trip,
      startDate: "2029-05-10",
      endDate: "2029-05-15",
      events: [],
    });
    expect(() =>
      mergePlan(base, add(base, { title: "Мой ужин" }), later(base)),
    ).toThrow(/«Мой ужин» слишком далеко/);
  });
  it("gives the same result when repeated or run on another device", () => {
    const mine = add(edit(base, "walk", { details: "Моё" }), {});
    const theirs = edit(base, "walk", { time: "19:00", details: "Общее" });
    const once = mergePlan(base, mine, theirs);
    expect(mergePlan(base, once, theirs)).toEqual(once);
    expect(mergePlan(theirs, once, theirs)).toEqual(once);
  });
  it("takes the organizer's version of shared events without a known base", () => {
    const mine = add(edit(base, "walk", { time: "11:00" }), {});
    const theirs = without(base, "hotel");
    const merged = mergePlan(presumedBase(mine, theirs), mine, theirs);
    expect(event(merged, "walk")?.time).toBe("18:00");
    expect(event(merged, "own")).toBeDefined();
  });
  it("leaves the followed plan out of an exported trip", () => {
    const room = { id: crypto.randomUUID(), revision: 1, trip: base };
    expect(exportTrip(followPlan(base, room))).toBe(exportTrip(base));
  });
  it("brings, keeps and removes prices", () => {
    const price = { amount: 45000, currency: "EUR" };
    const other = { amount: 100, currency: "AZN" };
    const priced = edit(base, "hotel", { price });
    expect(event(mergePlan(base, base, priced), "hotel")?.price).toEqual(price);
    expect(event(mergePlan(base, priced, base), "hotel")?.price).toEqual(price);
    // Removed by the organizer: it does not come back.
    expect(event(mergePlan(priced, priced, base), "hotel")).not.toHaveProperty(
      "price",
    );
    const mine = edit(base, "hotel", { price: other });
    expect(event(mergePlan(base, mine, priced), "hotel")?.price).toEqual(price);
  });
});
