import { describe, expect, it } from "vitest";
import { instantOf, sampleTrip, type Trip, type TripEvent } from "./model";
import { currentStay, remainingText, untilText, upNext } from "./today";

const zone = "Europe/Istanbul";
const at = (local: string) => instantOf(local, zone);
const event = (patch: Partial<TripEvent>): TripEvent => ({
  id: crypto.randomUUID(),
  kind: "activity",
  title: "Событие",
  date: "2027-05-10",
  time: "10:00",
  timeZone: zone,
  location: "",
  details: "",
  memberIds: [],
  ...patch,
});
const trip = (events: TripEvent[]): Trip => ({ ...sampleTrip, events });

describe("up next", () => {
  const flight = event({
    id: "flight",
    kind: "flight",
    title: "Баку → Стамбул",
    time: "08:00",
    endLocal: "2027-05-10T10:00",
    endTimeZone: zone,
  });
  const museum = event({ id: "museum", title: "Музей", time: "15:00" });
  const dinner = event({ id: "dinner", title: "Ужин", time: "20:00" });
  const hotel = event({
    id: "hotel",
    kind: "stay",
    title: "Отель",
    time: "14:00",
    endLocal: "2027-05-13T12:00",
    endTimeZone: zone,
  });
  const plan = trip([dinner, hotel, museum, flight]);

  it("shows an event in progress first", () => {
    const result = upNext(plan, at("2027-05-10T09:00"));
    expect(result?.event.id).toBe("flight");
    expect(result?.phase).toBe("now");
  });
  it("otherwise shows the next event to start, not an ongoing stay", () => {
    const result = upNext(plan, at("2027-05-10T16:00"));
    expect(result?.event.id).toBe("dinner");
    expect(result?.phase).toBe("next");
    expect(currentStay(plan, at("2027-05-10T16:00"))?.event.id).toBe("hotel");
  });
  it("shows the first event before the trip and nothing after it", () => {
    expect(upNext(plan, at("2027-05-01T12:00"))?.event.id).toBe("flight");
    expect(upNext(plan, at("2027-05-20T12:00"))).toBeNull();
    expect(currentStay(plan, at("2027-05-20T12:00"))).toBeNull();
  });
});

describe("countdown text", () => {
  it("formats minutes, hours and days", () => {
    expect(untilText(30_000)).toBe("сейчас");
    expect(untilText(25 * 60_000)).toBe("через 25 мин");
    expect(untilText(3 * 3_600_000 + 10 * 60_000)).toBe("через 3 ч 10 мин");
    expect(untilText(2 * 3_600_000)).toBe("через 2 ч");
    expect(untilText(4 * 86_400_000)).toBe("через 4 дн.");
  });
  it("formats time left in an event", () => {
    expect(remainingText(80 * 60_000)).toBe("ещё 1 ч 20 мин");
    expect(remainingText(10_000)).toBe("меньше минуты");
  });
});
