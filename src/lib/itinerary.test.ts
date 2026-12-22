import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import { buildItinerary, cityKey, routeOfTitle } from "./itinerary";

function flight(
  id: string,
  title: string,
  start: string,
  zone: string,
  end: string,
  endZone: string,
  memberIds = ["m"],
): TripEvent {
  return {
    id,
    kind: "flight",
    title,
    date: start.slice(0, 10),
    time: start.slice(11),
    timeZone: zone,
    endLocal: end,
    endTimeZone: endZone,
    location: "",
    details: "",
    memberIds,
  };
}

function trip(id: string, events: TripEvent[]): Trip {
  return {
    ...sampleTrip,
    id,
    title: id,
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    members: [
      { id: "m", name: "Mehdi Mammadov" },
      { id: "o", name: "Other" },
    ],
    events,
  };
}

describe("routeOfTitle and cityKey", () => {
  it("reads origin and destination from common title forms", () => {
    expect(routeOfTitle("Баку → Стамбул")).toEqual({
      from: "Баку",
      to: "Стамбул",
    });
    expect(routeOfTitle("Перелёт Стамбул — Берлин")).toEqual({
      from: "Стамбул",
      to: "Берлин",
    });
    expect(routeOfTitle("Прогулка по Каракёю")).toBeNull();
  });

  it("skips a flight or train number written before the route", () => {
    expect(routeOfTitle("S7 2507 — Москва → Новосибирск")).toEqual({
      from: "Москва",
      to: "Новосибирск",
    });
    expect(routeOfTitle("Рейс J2 077 – Баку (GYD) → Стамбул (IST)")).toEqual({
      from: "Баку (GYD)",
      to: "Стамбул (IST)",
    });
    expect(routeOfTitle("Поезд 742 - Санкт-Петербург -> Москва")).toEqual({
      from: "Санкт-Петербург",
      to: "Москва",
    });
    expect(routeOfTitle("Санкт-Петербург → Ростов-на-Дону")).toEqual({
      from: "Санкт-Петербург",
      to: "Ростов-на-Дону",
    });
  });

  it("drops an airline and flight number written after the destination", () => {
    expect(
      routeOfTitle(
        "Перелёт Phu Quoc Island — Da Nang, Sun PhuQuoc Airways 9G2962",
      ),
    ).toEqual({ from: "Phu Quoc Island", to: "Da Nang" });
    expect(routeOfTitle("Баку → Стамбул, рейс J2 077")).toEqual({
      from: "Баку",
      to: "Стамбул",
    });
    expect(routeOfTitle("Москва → Пекин, S7 5723")).toEqual({
      from: "Москва",
      to: "Пекин",
    });
  });

  it("keeps a region or airport written after the destination", () => {
    expect(routeOfTitle("Ханой → Da Nang, Vietnam")).toEqual({
      from: "Ханой",
      to: "Da Nang, Vietnam",
    });
    expect(routeOfTitle("Баку → Москва, Шереметьево")).toEqual({
      from: "Баку",
      to: "Москва, Шереметьево",
    });
  });

  it("ignores case, diacritics and airport codes", () => {
    expect(cityKey("München (MUC)")).toBe(cityKey("munchen"));
  });
});

describe("buildItinerary", () => {
  const legs = [
    flight(
      "f3",
      "Берлин → Мюнхен",
      "2026-12-16T10:00",
      "Europe/Berlin",
      "2026-12-16T11:05",
      "Europe/Berlin",
    ),
    flight(
      "f1",
      "Баку → Стамбул",
      "2026-12-14T09:30",
      "Asia/Baku",
      "2026-12-14T11:40",
      "Europe/Istanbul",
    ),
    flight(
      "f2",
      "Стамбул → Берлин",
      "2026-12-15T08:00",
      "Europe/Istanbul",
      "2026-12-15T09:30",
      "Europe/Berlin",
    ),
  ];

  it("orders legs by instant across time zones and builds the route", () => {
    const result = buildItinerary(
      [
        { tripId: "a", memberId: "m" },
        { tripId: "b", memberId: "m" },
      ],
      [trip("a", legs.slice(0, 2)), trip("b", [legs[2]])],
    );
    expect(result.items.map((i) => i.event.id)).toEqual(["f1", "f2", "f3"]);
    expect(result.route).toEqual(["Баку", "Стамбул", "Берлин", "Мюнхен"]);
    expect(result.warnings).toEqual([]);
  });

  it("includes only events of the linked members", () => {
    const other = { ...legs[1], id: "x", memberIds: ["o"] };
    const result = buildItinerary(
      [{ tripId: "a", memberId: "m" }],
      [trip("a", [other, legs[0]])],
    );
    expect(result.items.map((i) => i.event.id)).toEqual(["f3"]);
  });

  it("warns about a missing leg between different cities", () => {
    const result = buildItinerary(
      [{ tripId: "a", memberId: "m" }],
      [trip("a", [legs[1], legs[0]])],
    );
    expect(result.route).toEqual(["Баку", "Стамбул", null, "Берлин", "Мюнхен"]);
    expect(result.warnings.map((w) => w.kind)).toEqual(["gap"]);
  });

  it("warns about overlapping journeys and short connections", () => {
    const overlap = buildItinerary(
      [{ tripId: "a", memberId: "m" }],
      [
        trip("a", [
          legs[1],
          flight(
            "o1",
            "Стамбул → Анкара",
            "2026-12-14T11:00",
            "Europe/Istanbul",
            "2026-12-14T12:00",
            "Europe/Istanbul",
          ),
        ]),
      ],
    );
    expect(overlap.warnings.map((w) => w.kind)).toEqual(["overlap"]);
    const short = buildItinerary(
      [{ tripId: "a", memberId: "m" }],
      [
        trip("a", [
          legs[1],
          flight(
            "s1",
            "Стамбул → Анкара",
            "2026-12-14T12:10",
            "Europe/Istanbul",
            "2026-12-14T13:10",
            "Europe/Istanbul",
          ),
        ]),
      ],
    );
    expect(short.warnings).toMatchObject([
      { kind: "short-connection", message: expect.stringContaining("30 мин") },
    ]);
  });

  it("warns about an activity during a flight and two stays at once", () => {
    const walk: TripEvent = {
      ...legs[1],
      id: "walk",
      kind: "activity",
      title: "Встреча",
      time: "10:00",
      endLocal: undefined,
      endTimeZone: undefined,
    };
    const stay = (id: string, from: string, to: string): TripEvent => ({
      ...walk,
      id,
      kind: "stay",
      title: id,
      date: from,
      time: "15:00",
      timeZone: "Europe/Berlin",
      endLocal: `${to}T12:00`,
      endTimeZone: "Europe/Berlin",
    });
    const result = buildItinerary(
      [{ tripId: "a", memberId: "m" }],
      [
        trip("a", [
          legs[1],
          walk,
          stay("Hotel A", "2026-12-15", "2026-12-17"),
          stay("Hotel B", "2026-12-16", "2026-12-18"),
          stay("Hotel C", "2026-12-18", "2026-12-19"),
        ]),
      ],
    );
    expect(result.warnings.map((w) => w.kind)).toEqual([
      "during-travel",
      "double-stay",
    ]);
  });
});

describe("activity overlap", () => {
  it("warns when two activities of a person overlap", () => {
    const activity = (id: string, time: string, end?: string): TripEvent => ({
      id,
      kind: "activity",
      title: id,
      date: "2026-12-10",
      time,
      timeZone: "Europe/Berlin",
      ...(end
        ? { endLocal: `2026-12-10T${end}`, endTimeZone: "Europe/Berlin" }
        : {}),
      location: "",
      details: "",
      memberIds: ["m"],
    });
    const result = buildItinerary(
      [{ tripId: "t", memberId: "m" }],
      [
        trip("t", [
          activity("a", "12:00", "14:00"),
          activity("b", "13:00"),
          activity("c", "15:00"),
        ]),
      ],
    );
    expect(result.warnings.map((w) => [w.kind, w.eventIds])).toEqual([
      ["activity-overlap", ["a", "b"]],
    ]);
  });
});
