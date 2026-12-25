import { describe, expect, it } from "vitest";
import { eventLength, eventNotes, eventStatus, noteParts } from "./event-facts";
import { instantOf, sampleTrip, type TripEvent } from "./model";

const [flight, hotel, walk] = sampleTrip.events;
const at = (local: string) => instantOf(local, "Europe/Istanbul");

describe("when an event is", () => {
  it("counts down, then says it is going on, then that it is over", () => {
    expect(eventStatus(flight, at("2027-05-10T07:30"))).toBe("через 1 ч");
    expect(eventStatus(flight, at("2027-05-10T10:40"))).toBe("сейчас, ещё 1 ч");
    expect(eventStatus(flight, at("2027-05-10T12:00"))).toBe("завершено");
  });
  it("does not guess the end of an event without one", () => {
    const open: TripEvent = { ...walk, endLocal: undefined };
    expect(eventStatus(open, at("2027-05-10T18:30"))).toBe("");
    expect(eventLength(open)).toBe("");
  });
  it("counts the time on the way across time zones", () => {
    // 09:30 in Baku is 08:30 in Istanbul.
    expect(eventLength(flight)).toBe("в пути 3 ч 10 мин");
  });
  it("counts nights for a stay", () => {
    expect(eventLength(hotel)).toBe("5 ночей");
    expect(eventLength({ ...hotel, endLocal: "2027-05-10T22:00" })).toBe("");
  });
});

describe("notes", () => {
  it("leave out the participants line that has its own place", () => {
    const details = "Участники: Anna Ivanova\nРейс J2 077\n";
    expect(eventNotes({ ...flight, details })).toBe("Рейс J2 077");
  });
  it("turn web addresses into links and nothing else", () => {
    const text =
      "Билеты (https://example.com/a?b=1). Код https://example.com/x_(y), javascript:alert(1)";
    const parts = noteParts(text);
    expect(parts.map((part) => part.text).join("")).toBe(text);
    expect(parts.flatMap((part) => part.href ?? [])).toEqual([
      "https://example.com/a?b=1",
      "https://example.com/x_(y)",
    ]);
  });
});
