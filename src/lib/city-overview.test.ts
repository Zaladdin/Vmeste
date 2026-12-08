import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip, type TripEvent } from "./model";
import { EMPTY_CITY_DIRECTORY, createCityResolver } from "./cities";
import { buildCityIndex, cityDay, listCities } from "./city-overview";

function event(
  patch: Partial<TripEvent> & Pick<TripEvent, "id" | "kind" | "title">,
): TripEvent {
  return {
    date: "2026-12-10",
    time: "10:00",
    timeZone: "Asia/Baku",
    location: "",
    details: "",
    memberIds: ["a", "b"],
    ...patch,
  };
}

const trip: Trip = {
  ...sampleTrip,
  id: "t1",
  title: "Германия",
  startDate: "2026-12-09",
  endDate: "2026-12-20",
  members: [
    { id: "a", name: "Aysel" },
    { id: "b", name: "Bahruz" },
  ],
  events: [
    event({
      id: "f1",
      kind: "flight",
      title: "Баку → Munich (MUC)",
      date: "2026-12-10",
      time: "07:00",
      endLocal: "2026-12-10T10:30",
      endTimeZone: "Europe/Berlin",
    }),
    event({
      id: "h1",
      kind: "stay",
      title: "Hotel Bayerischer Hof",
      location: "Promenadeplatz 2, München",
      date: "2026-12-10",
      time: "15:00",
      timeZone: "Europe/Berlin",
      endLocal: "2026-12-13T11:00",
      endTimeZone: "Europe/Berlin",
    }),
    event({
      id: "act",
      kind: "activity",
      title: "Музей BMW",
      date: "2026-12-11",
      time: "12:00",
      timeZone: "Europe/Berlin",
      memberIds: ["a"],
    }),
    event({
      id: "f2",
      kind: "transport",
      title: "Поезд München → Berlin",
      date: "2026-12-13",
      time: "12:00",
      timeZone: "Europe/Berlin",
      endLocal: "2026-12-13T16:00",
      endTimeZone: "Europe/Berlin",
      memberIds: ["b"],
    }),
  ],
};

const index = buildCityIndex([trip], createCityResolver(EMPTY_CITY_DIRECTORY));
const munich = "city:" + 22;

describe("city overview", () => {
  it("lists cities once whatever the spelling, with their days", () => {
    const cities = listCities(index);
    const m = cities.find((c) => c.city.name === "Мюнхен")!;
    expect(m.spellings).toEqual(["Мюнхен", "München", "Munich (MUC)"]);
    expect(m.firstDay).toBe("2026-12-10");
    expect(m.lastDay).toBe("2026-12-20");
    expect(m.people).toBe(2);
    expect(cities.map((c) => c.city.name)).toContain("Берлин");
  });
  it("shows arrivals in the city's local time, stays, events and who is there", () => {
    const key = listCities(index).find((c) => c.city.name === "Мюнхен")!.city
      .key;
    expect(key).toBe(munich);
    const day = cityDay(index, key, "2026-12-10");
    expect(day.arrivals.map((m) => [m.event.id, m.arriveTime])).toEqual([
      ["f1", "10:30"],
    ]);
    expect(day.stays.map((s) => s.event.id)).toEqual(["h1"]);
    expect(day.present.map((p) => p.name)).toEqual(["Aysel", "Bahruz"]);
    const museum = cityDay(index, key, "2026-12-11").events[0];
    expect(museum).toMatchObject({
      inferred: true,
      people: [{ name: "Aysel" }],
    });
  });
  it("moves a traveller to the next city on departure day", () => {
    const key = listCities(index).find((c) => c.city.name === "Мюнхен")!.city
      .key;
    const leaving = cityDay(index, key, "2026-12-13");
    expect(leaving.departures.map((m) => m.event.id)).toEqual(["f2"]);
    const later = cityDay(index, key, "2026-12-14");
    expect(later.present.map((p) => p.name)).toEqual(["Aysel"]);
    const berlin = listCities(index).find((c) => c.city.name === "Берлин")!.city
      .key;
    expect(
      cityDay(index, berlin, "2026-12-14").present.map((p) => p.name),
    ).toEqual(["Bahruz"]);
  });
  it("counts one person across trips through the given resolver", () => {
    const second = {
      ...trip,
      id: "t2",
      title: "Снова",
      members: [{ id: "x", name: "AYSEL" }],
      events: [
        event({
          id: "g",
          kind: "flight",
          title: "Baku → MUC",
          date: "2026-12-15",
          time: "07:00",
          memberIds: ["x"],
        }),
      ],
    };
    const merged = buildCityIndex(
      [trip, second],
      createCityResolver(EMPTY_CITY_DIRECTORY),
      (tripId, memberId) =>
        tripId === "t2" || memberId === "a"
          ? { key: "p-aysel", name: "Aysel" }
          : { key: `${tripId}:${memberId}`, name: "Bahruz" },
    );
    const m = listCities(merged).find((c) => c.city.name === "Мюнхен")!;
    expect(m.people).toBe(2);
  });
});

describe("moves written with a flight number", () => {
  it("counts a flight titled with its number before the route", () => {
    const numbered = buildCityIndex(
      [
        {
          ...trip,
          events: [
            event({
              id: "s7",
              kind: "flight",
              title: "S7 2507 — Москва → Новосибирск",
              date: "2027-02-05",
              time: "13:40",
              timeZone: "Europe/Moscow",
            }),
          ],
        },
      ],
      createCityResolver(EMPTY_CITY_DIRECTORY),
    );
    expect(
      numbered.moves.map((move) => [move.from.name, move.to.name]),
    ).toEqual([["Москва", "Новосибирск"]]);
  });
});
