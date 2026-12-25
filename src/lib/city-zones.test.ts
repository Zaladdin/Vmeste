import { describe, expect, it } from "vitest";
import { BUILTIN_CITIES } from "./city-aliases";
import { eventZones, routeZoneFix, zoneOfPlace } from "./city-zones";
import { zoneCity, zoneOptions } from "./time-zones";

describe("zone of a place", () => {
  it("knows cities in any spelling, airport codes and a country after a comma", () => {
    expect(zoneOfPlace("Баку")).toBe("Asia/Baku");
    expect(zoneOfPlace("Istanbul")).toBe("Europe/Istanbul");
    expect(zoneOfPlace("FCO")).toBe("Europe/Rome");
    expect(zoneOfPlace("Мюнхен (MUC)")).toBe("Europe/Berlin");
    expect(zoneOfPlace("Рим, Италия")).toBe("Europe/Rome");
    expect(zoneOfPlace("Рига")).toBe("Europe/Riga");
  });
  it("does not guess an unknown place", () => {
    expect(zoneOfPlace("Урюпинск")).toBeUndefined();
    expect(zoneOfPlace("")).toBeUndefined();
  });
  it("has a zone from the picker for every built-in city", () => {
    const listed = new Set(zoneOptions().map((option) => option.value));
    for (const [name] of BUILTIN_CITIES) {
      const zone = zoneOfPlace(name);
      expect(zone, name).toBeDefined();
      expect(listed.has(zone!), name).toBe(true);
      expect(zoneCity(zone!), name).not.toMatch(/[A-Za-z]/);
    }
  });
});

describe("event zones", () => {
  const trip = "Europe/Istanbul";
  it("takes each end of a flight from its route", () => {
    expect(eventZones("flight", "Баку → Рим", trip)).toEqual({
      start: "Asia/Baku",
      end: "Europe/Rome",
    });
  });
  it("leaves an unknown flight city empty instead of using the trip zone", () => {
    expect(eventZones("flight", "Баку → Урюпинск", trip)).toEqual({
      start: "Asia/Baku",
      end: "",
    });
    expect(eventZones("flight", "", trip)).toEqual({ start: "", end: "" });
  });
  it("uses the trip zone for a transfer between unknown towns", () => {
    expect(eventZones("transport", "Вокзал → Отель", trip)).toEqual({
      start: trip,
      end: trip,
    });
    expect(eventZones("transport", "Рим → Флоренция", trip)).toEqual({
      start: "Europe/Rome",
      end: "Europe/Rome",
    });
  });
  it("keeps stays and activities in the trip zone", () => {
    expect(eventZones("stay", "Рим → Баку", trip)).toEqual({
      start: trip,
      end: trip,
    });
  });
});

describe("fixing saved zones", () => {
  it("offers the route's zones when a flight was saved in another clock", () => {
    expect(
      routeZoneFix(
        "Баку → Стамбул",
        { start: "Europe/Istanbul", end: "Europe/Istanbul" },
        "2027-05-10",
      ),
    ).toEqual({ start: "Asia/Baku", end: "Europe/Istanbul" });
  });
  it("stays quiet for the same clock, unknown cities and a missing date", () => {
    const rome = { start: "Europe/Rome", end: "Europe/Rome" };
    expect(routeZoneFix("Берлин → Рим", rome, "2027-05-10")).toBeNull();
    expect(routeZoneFix("Ужин", rome, "2027-05-10")).toBeNull();
    expect(routeZoneFix("Баку → Рим", rome, "")).toBeNull();
  });
});
