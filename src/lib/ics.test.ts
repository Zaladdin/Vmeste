import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import { foldLine, icsText, icsTime, tripCalendar } from "./ics";

const flight: TripEvent = {
  id: "flight-1",
  kind: "flight",
  title: "Баку → Стамбул",
  date: "2027-05-10",
  time: "08:00",
  timeZone: "Asia/Baku",
  endLocal: "2027-05-10T09:30",
  endTimeZone: "Europe/Istanbul",
  location: "Аэропорт GYD, терминал 1",
  details: "Рейс J2 091\nМесто 12A",
  memberIds: [],
};
const hotel: TripEvent = {
  ...flight,
  id: "hotel-1",
  kind: "stay",
  title: "Отель; Султанахмет",
  time: "14:00",
  timeZone: "Europe/Istanbul",
  endLocal: "2027-05-13T12:00",
  endTimeZone: "Europe/Istanbul",
  location: "",
  details: "",
};
const walk: TripEvent = {
  ...hotel,
  id: "walk-1",
  kind: "activity",
  title: "Прогулка",
  time: "18:00",
  endLocal: undefined,
  endTimeZone: undefined,
};
const trip: Trip = { ...sampleTrip, events: [flight, hotel, walk] };
const calendar = tripCalendar(trip, Date.UTC(2027, 0, 1));
const unfolded = calendar.replace(/\r\n /g, "");

describe("calendar export", () => {
  it("writes each event at its exact UTC moment across time zones", () => {
    // 08:00 in Baku (UTC+4) and 09:30 in Istanbul (UTC+3).
    expect(unfolded).toContain("DTSTART:20270510T040000Z");
    expect(unfolded).toContain("DTEND:20270510T063000Z");
    expect(unfolded).toContain("UID:flight-1@vmeste");
  });
  it("gives events without an end a default length", () => {
    expect(unfolded).toContain("DTSTART:20270510T150000Z");
    expect(unfolded).toContain("DTEND:20270510T160000Z");
  });
  it("adds reminders before departure and before check-out", () => {
    expect(unfolded).toContain("TRIGGER:-P1D");
    expect(unfolded).toContain("TRIGGER:-PT3H");
    expect(unfolded).toContain("TRIGGER;RELATED=END:-PT1H");
    expect(unfolded).toContain("Выселение через час: Отель\\; Султанахмет");
  });
  it("escapes text and uses CRLF line endings", () => {
    expect(unfolded).toContain("LOCATION:Аэропорт GYD\\, терминал 1");
    expect(unfolded).toContain("DESCRIPTION:Рейс J2 091\\nМесто 12A");
    expect(calendar.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(calendar.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(calendar.split("\r\n").every((line) => !line.includes("\n"))).toBe(
      true,
    );
  });
});

describe("calendar helpers", () => {
  it("formats UTC time and escapes special characters", () => {
    expect(icsTime(Date.UTC(2027, 4, 10, 4, 0, 0))).toBe("20270510T040000Z");
    expect(icsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
  });
  it("folds long lines at 75 bytes without breaking Cyrillic letters", () => {
    const line = `SUMMARY:${"Путешествие ".repeat(12)}`;
    const folded = foldLine(line);
    const encoder = new TextEncoder();
    for (const part of folded.split("\r\n"))
      expect(encoder.encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });
});
