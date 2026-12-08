import { describe, expect, it, vi } from "vitest";
import { sampleTrip, type TripEvent } from "./model";
import {
  createPlaceLookup,
  destinationView,
  knownTripPoints,
  mapPlacesForDay,
  mapLabelLayout,
  parseMapCoordinate,
  parsePhotonResults,
  parseRememberedPlaces,
  placeKey,
  tripCityPoints,
} from "./atlas-map";
import { BUILTIN_CITIES, BUILTIN_CITY_POINTS } from "./city-aliases";

const event = (patch: Partial<TripEvent>): TripEvent => ({
  id: "event",
  kind: "activity",
  title: "A public place",
  date: "2027-05-10",
  time: "12:00",
  timeZone: "Europe/Istanbul",
  location: "Galata Tower, Istanbul",
  details: "Private booking code and passenger names must never be queried",
  memberIds: [],
  ...patch,
});

const feature = (lon: unknown, lat: unknown, name = "Galata Tower") => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lon, lat] },
  properties: { name, city: "Istanbul", country: "Türkiye" },
});

describe("Atlas map places", () => {
  it("keeps a marker label inside the map without moving its numbered geographic anchor", () => {
    expect(mapLabelLayout(260, 390, 200)).toEqual({
      side: "left",
      maxWidth: 200,
    });
    expect(mapLabelLayout(70, 390, 200)).toEqual({
      side: "right",
      maxWidth: 200,
    });
    expect(mapLabelLayout(160, 320, 225)).toEqual({
      side: "right",
      maxWidth: 170,
    });
  });
  it("uses only selected-day public location fields and keeps an ongoing hotel", () => {
    const trip = {
      ...sampleTrip,
      events: [
        event({ id: "walk", time: "17:00" }),
        event({
          id: "flight",
          kind: "flight",
          location: "Departure airport in Baku",
        }),
        event({ id: "tomorrow", date: "2027-05-11" }),
        event({ id: "no-address", location: "" }),
        event({
          id: "hotel",
          kind: "stay",
          date: "2027-05-09",
          endLocal: "2027-05-12T12:00",
          endTimeZone: "Europe/Istanbul",
          location: "Karaköy Rooms, Istanbul",
        }),
      ],
    };
    const selection = mapPlacesForDay(trip, "2027-05-10");
    expect(selection.places.map((p) => p.eventIds)).toEqual([
      ["hotel"],
      ["walk"],
    ]);
    expect(selection.places.map((p) => p.query)).toEqual([
      "Karaköy Rooms, Istanbul",
      "Galata Tower, Istanbul",
    ]);
    expect(JSON.stringify(selection)).not.toContain("Private booking");
    expect(JSON.stringify(selection)).not.toContain("Baku");
  });

  it("deduplicates repeated addresses and bounds an explicit lookup to 12 places", () => {
    const trip = {
      ...sampleTrip,
      events: [
        event({ id: "a" }),
        event({ id: "b", location: "  Galata   Tower, Istanbul  " }),
        ...Array.from({ length: 15 }, (_, n) =>
          event({ id: `extra-${n}`, location: `Public place ${n}` }),
        ),
      ],
    };
    const result = mapPlacesForDay(trip, "2027-05-10");
    expect(result.places).toHaveLength(12);
    expect(result.places[0].eventIds).toEqual(["a", "b"]);
    expect(result.omitted).toBe(4);
  });

  it("reads explicit latitude/longitude without guessing coordinates from prose", () => {
    expect(parseMapCoordinate("41.0256, 28.9744")).toEqual({
      lat: 41.0256,
      lon: 28.9744,
    });
    expect(parseMapCoordinate("geo:41.0256,28.9744")).toEqual({
      lat: 41.0256,
      lon: 28.9744,
    });
    for (const value of [
      "Istanbul",
      "91,29",
      "41,181",
      "NaN,2",
      "41,29,5",
      "address 41,29",
    ])
      expect(parseMapCoordinate(value)).toBeNull();
  });

  it("rejects malformed geocoder points and keeps untrusted labels as plain strings", () => {
    const results = parsePhotonResults({
      type: "FeatureCollection",
      features: [
        feature(28.9, 41.1, "<img onerror=alert(1)>"),
        feature("28.9", 41.1),
        feature(28.9, 100),
        { geometry: { type: "Polygon", coordinates: [28.9, 41.1] } },
      ],
    });
    expect(results).toEqual([
      {
        lat: 41.1,
        lon: 28.9,
        label: "<img onerror=alert(1)>, Istanbul, Türkiye",
      },
    ]);
    expect(parsePhotonResults(null)).toEqual([]);
    expect(parsePhotonResults({ features: {} })).toEqual([]);
  });

  it("does not collapse ambiguous matches to an invented single location", () => {
    expect(
      parsePhotonResults({
        features: [feature(28.9, 41.1), feature(28.8, 41.2)],
      }),
    ).toHaveLength(2);
  });
});

describe("bounded explicit geocoding", () => {
  it("serializes lookups, honors spacing, caches queries and sends no extra trip data", async () => {
    let now = 100;
    const waits: number[] = [];
    const fetcher = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(JSON.stringify({ features: [feature(28.9, 41.1)] }), {
          status: 200,
        }),
    );
    const lookup = createPlaceLookup({
      fetcher,
      now: () => now,
      wait: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    await Promise.all([
      lookup.search("Galata Tower"),
      lookup.search("Karaköy Rooms"),
    ]);
    await lookup.search("  Galata  Tower ");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([1100]);
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.origin).toBe("https://photon.komoot.io");
    expect(url.searchParams.get("q")).toBe("Galata Tower");
    expect(url.searchParams.get("limit")).toBe("3");
    expect(url.searchParams.has("lang")).toBe(false);
  });

  it("never retries throttled requests automatically or caches a failed lookup", async () => {
    const fetcher = vi.fn(
      async () => new Response("too many", { status: 429 }),
    );
    const lookup = createPlaceLookup({ fetcher });
    await expect(lookup.search("Galata Tower")).rejects.toThrow(
      /временно|позже/i,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(lookup.peek("Galata Tower")).toBeUndefined();
  });

  it("aborts before sending a request when the screen is already gone", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn(async () => new Response("{}"));
    const lookup = createPlaceLookup({ fetcher });
    await expect(
      lookup.search("Galata Tower", controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not mistake a malformed provider response for an unknown address", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "unavailable" }), { status: 200 }),
    );
    const lookup = createPlaceLookup({ fetcher });
    await expect(lookup.search("Galata Tower")).rejects.toThrow(
      /неожиданный ответ/i,
    );
    expect(lookup.peek("Galata Tower")).toBeUndefined();
  });

  it("does not cache a lookup aborted while its response is still pending", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(
      async (_url: string, options?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          ),
        ),
    );
    const lookup = createPlaceLookup({ fetcher });
    const pending = lookup.search("Galata Tower", controller.signal);
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(lookup.peek("Galata Tower")).toBeUndefined();
  });
});

describe("remembered map points", () => {
  it("keys addresses regardless of spacing and case", () => {
    expect(placeKey("  Sultanahmet   Meydanı ")).toBe(
      placeKey("sultanahmet meydanı"),
    );
  });
  it("keeps only valid stored points", () => {
    const places = parseRememberedPlaces({
      good: { lat: 41.0, lon: 28.97, label: "Стамбул" },
      badLat: { lat: 120, lon: 0, label: "x" },
      badLabel: { lat: 1, lon: 1, label: 5 },
      notObject: "x",
    });
    expect([...places.keys()]).toEqual(["good"]);
    expect(parseRememberedPlaces(null).size).toBe(0);
    expect(parseRememberedPlaces([1, 2]).size).toBe(0);
  });
});

describe("map view without points for the day", () => {
  const named = (
    osm_key: string,
    osm_value: string,
    type: string,
    lon: number,
    lat: number,
  ) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      name: "Азия",
      osm_key,
      osm_value,
      type,
      country: "Қазақстан",
    },
  });

  it("ignores a dwelling or a shop that only shares the destination's name", () => {
    const results = parsePhotonResults({
      features: [
        named("place", "isolated_dwelling", "locality", 50.46, 49.82),
        named("tourism", "hostel", "house", 37.74, 55.67),
      ],
    });
    expect(results.every((result) => result.area === undefined)).toBe(true);
    expect(destinationView(results)).toBeNull();
  });

  it("frames a country, a region or a city at a zoom that shows the whole area", () => {
    const results = parsePhotonResults({
      features: [
        named("amenity", "restaurant", "house", 69.19, 41.27),
        named("place", "country", "country", 104.1, 35.8),
      ],
    });
    expect(destinationView(results)).toEqual({
      center: [35.8, 104.1],
      zoom: 5,
    });
    const city = parsePhotonResults({
      features: [named("boundary", "administrative", "city", 116.4, 39.9)],
    });
    expect(destinationView(city)).toEqual({ center: [39.9, 116.4], zoom: 11 });
  });

  it("uses points already known for other days of the trip, once each", () => {
    const trip = {
      ...sampleTrip,
      events: [
        event({ id: "hotel", location: "Beijing hotel" }),
        event({ id: "again", location: " beijing  HOTEL " }),
        event({ id: "coords", location: "31.23, 121.47" }),
        event({ id: "unknown", location: "Nowhere searched yet" }),
        event({ id: "empty", location: "" }),
      ],
    };
    const remembered = new Map([
      [placeKey("Beijing hotel"), { lat: 39.9, lon: 116.4 }],
    ]);
    expect(knownTripPoints(trip, remembered)).toEqual([
      [39.9, 116.4],
      [31.23, 121.47],
    ]);
  });
});

describe("map view from the cities a trip names", () => {
  it("has a centre for every built-in city", () => {
    for (const [name] of BUILTIN_CITIES)
      expect(BUILTIN_CITY_POINTS[name]).toBeDefined();
  });

  it("frames the day's flights and stays by their cities, without any search", () => {
    const trip = {
      ...sampleTrip,
      events: [
        event({
          id: "moscow",
          kind: "flight",
          date: "2027-02-05",
          title: "S7 2507 — Москва → Новосибирск",
          location: "Домодедово",
        }),
        event({
          id: "beijing",
          kind: "flight",
          date: "2027-02-05",
          title: "S7 5723 — Новосибирск → Пекин",
        }),
        event({
          id: "stay",
          kind: "stay",
          date: "2027-02-05",
          title: "Проживание в base-Beijing Wangfujing Serviced Apartment",
          location: "Shanghai",
        }),
        event({
          id: "later",
          date: "2027-02-09",
          title: "Walk",
          location: "Tokyo",
        }),
      ],
    };
    expect(tripCityPoints(trip, "2027-02-05")).toEqual([
      [55.76, 37.62],
      [55.03, 82.92],
      [39.9, 116.41],
      [31.23, 121.47],
    ]);
    expect(tripCityPoints(trip, "2027-02-07")).toEqual([]);
    expect(tripCityPoints(trip)).toContainEqual([35.68, 139.69]);
  });

  it("ignores a city it does not know rather than guessing", () => {
    const trip = {
      ...sampleTrip,
      events: [
        event({ id: "x", title: "Поезд Тында → Нерюнгри", location: "" }),
      ],
    };
    expect(tripCityPoints(trip)).toEqual([]);
  });
});
