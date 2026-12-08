import { instantOf, type Trip, type TripEvent } from "./model";
import { BUILTIN_CITY_POINTS } from "./city-aliases";
import { cityInText, createCityResolver, EMPTY_CITY_DIRECTORY } from "./cities";
import { routeOfTitle } from "./itinerary";

export type MapCoordinate = { lat: number; lon: number };
export type MapSearchResult = MapCoordinate & {
  label: string;
  /** Map zoom that shows the whole area, set only for countries, regions and towns. */
  area?: number;
};
export type MapPlace = {
  query: string;
  title: string;
  eventIds: string[];
  coordinate: MapCoordinate | null;
};

const normalized = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/gu, " ");
const queryKey = (value: string) => normalized(value).toLocaleLowerCase("ru");
const MAX_PLACES = 12;
/** Most remembered addresses kept per account. */
export const MAX_REMEMBERED_PLACES = 500;

/** Same address, different spacing or case, maps to one remembered point. */
export function placeKey(query: string): string {
  return queryKey(query);
}

/** Remembered points from storage; anything malformed is ignored. */
export function parseRememberedPlaces(
  value: unknown,
): Map<string, MapSearchResult> {
  const places = new Map<string, MapSearchResult>();
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return places;
  for (const [key, entry] of Object.entries(value).slice(
    0,
    MAX_REMEMBERED_PLACES,
  )) {
    if (typeof entry !== "object" || entry === null) continue;
    const { lat, lon, label } = entry as Record<string, unknown>;
    if (
      key.length > 0 &&
      key.length <= 300 &&
      validCoordinate(lat, lon) &&
      typeof label === "string" &&
      label.length <= 300
    )
      places.set(key, { lat, lon: lon as number, label });
  }
  return places;
}

/** Labels may flip around the marker; the 44px numbered anchor stays put. */
export function mapLabelLayout(
  anchorX: number,
  mapWidth: number,
  preferredWidth: number,
): { side: "left" | "right"; maxWidth: number } {
  const right = mapWidth - anchorX + 22 - 12;
  const left = anchorX + 22 - 12;
  const side = right < preferredWidth && left > right ? "left" : "right";
  return {
    side,
    maxWidth: Math.max(
      44,
      Math.min(preferredWidth, side === "left" ? left : right),
    ),
  };
}

function validCoordinate(lat: unknown, lon: unknown): lat is number {
  return (
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lon === "number" &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180
  );
}

export function parseMapCoordinate(value: string): MapCoordinate | null {
  const match = normalized(value).match(
    /^(?:geo:)?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/u,
  );
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return validCoordinate(lat, lon) ? { lat, lon } : null;
}

/** Flight locations describe departure airports, not an arrival-side city point. */
export function mapPlacesForDay(
  trip: Trip,
  day: string,
): { places: MapPlace[]; omitted: number } {
  const events = trip.events.filter((event) => {
    if (event.kind === "flight" || !event.location.trim()) return false;
    return (
      event.date === day ||
      (event.kind === "stay" &&
        event.date < day &&
        !!event.endLocal &&
        event.endLocal.slice(0, 10) >= day)
    );
  });
  const time = (event: TripEvent) =>
    instantOf(`${event.date}T${event.time}`, event.timeZone);
  const grouped = new Map<string, MapPlace>();
  for (const event of [...events].sort((a, b) => time(a) - time(b))) {
    const query = normalized(event.location);
    const key = queryKey(query);
    const previous = grouped.get(key);
    if (previous) previous.eventIds.push(event.id);
    else
      grouped.set(key, {
        query,
        title: event.title,
        eventIds: [event.id],
        coordinate: parseMapCoordinate(query),
      });
  }
  const all = [...grouped.values()];
  return {
    places: all.slice(0, MAX_PLACES),
    omitted: Math.max(0, all.length - MAX_PLACES),
  };
}

const PLACE_ZOOM: Record<string, number> = {
  continent: 3,
  country: 5,
  state: 6,
  region: 6,
  province: 6,
  archipelago: 6,
  county: 8,
  island: 9,
  city: 11,
  municipality: 11,
  town: 12,
  borough: 13,
  suburb: 13,
  village: 13,
};
const BOUNDARY_ZOOM: Record<string, number> = {
  country: 5,
  state: 6,
  county: 8,
  city: 11,
  district: 12,
};

/** A dwelling, shop or street that merely shares the name is not an area. */
function areaZoom(properties: Record<string, unknown>): number | undefined {
  const { osm_key: key, osm_value: value, type } = properties;
  if (key === "place" && typeof value === "string") return PLACE_ZOOM[value];
  if (
    key === "boundary" &&
    value === "administrative" &&
    typeof type === "string"
  )
    return BOUNDARY_ZOOM[type];
  return undefined;
}

/** Where to look when a trip's destination is searched by name; null keeps the world view. */
export function destinationView(
  results: MapSearchResult[],
): { center: [number, number]; zoom: number } | null {
  const area = results.find((result) => result.area !== undefined);
  return area
    ? { center: [area.lat, area.lon], zoom: area.area as number }
    : null;
}

/** Points already known for any day of the trip, without a new address search. */
export function knownTripPoints(
  trip: Trip,
  remembered: ReadonlyMap<string, MapCoordinate>,
): [number, number][] {
  const points = new Map<string, [number, number]>();
  for (const event of trip.events) {
    const query = normalized(event.location);
    if (!query) continue;
    const point = parseMapCoordinate(query) ?? remembered.get(queryKey(query));
    if (point) points.set(`${point.lat},${point.lon}`, [point.lat, point.lon]);
  }
  return [...points.values()];
}

const builtinCities = createCityResolver(EMPTY_CITY_DIRECTORY);

/** "S7 2507 — Москва → Новосибирск": the cities around the arrow, after any flight number. */
function arrowRoute(title: string): { from: string; to: string } | null {
  const parts = title.split(/\s*(?:→|->|⟶)\s*/u);
  if (parts.length !== 2) return null;
  const from =
    parts[0]
      .split(/\s+[—–-]\s+/u)
      .pop()
      ?.trim() ?? "";
  const to = parts[1].trim();
  return from && to ? { from, to } : null;
}

function eventCities(event: TripEvent): [number, number][] {
  const route = routeOfTitle(event.title) ?? arrowRoute(event.title);
  const refs = route
    ? [builtinCities.resolve(route.from), builtinCities.resolve(route.to)]
    : [
        cityInText(event.location, builtinCities) ??
          cityInText(event.title, builtinCities),
      ];
  return refs.flatMap((ref) => {
    const point = ref?.key.startsWith("city:")
      ? BUILTIN_CITY_POINTS[ref.name]
      : undefined;
    return point ? [[point[0], point[1]] as [number, number]] : [];
  });
}

/** Built-in cities named in the day's events (or in the whole trip without a day). Works offline. */
export function tripCityPoints(trip: Trip, day?: string): [number, number][] {
  const points = new Map<string, [number, number]>();
  for (const event of trip.events)
    if (day === undefined || event.date === day)
      for (const point of eventCities(event))
        points.set(point.join(","), point);
  return [...points.values()];
}

export function parsePhotonResults(value: unknown): MapSearchResult[] {
  if (
    !value ||
    typeof value !== "object" ||
    !("features" in value) ||
    !Array.isArray(value.features)
  )
    return [];
  const results: MapSearchResult[] = [];
  for (const item of value.features.slice(0, 12)) {
    if (
      !item ||
      typeof item !== "object" ||
      !item.geometry ||
      item.geometry.type !== "Point" ||
      !Array.isArray(item.geometry.coordinates)
    )
      continue;
    const [lon, lat] = item.geometry.coordinates;
    if (!validCoordinate(lat, lon)) continue;
    const properties =
      item.properties && typeof item.properties === "object"
        ? item.properties
        : {};
    const parts = [
      properties.name,
      properties.street,
      properties.city,
      properties.state,
      properties.country,
    ].filter(
      (part): part is string => typeof part === "string" && !!part.trim(),
    );
    const label =
      [...new Set(parts.map(normalized))].join(", ").slice(0, 400) ||
      `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    const area = areaZoom(properties);
    if (!results.some((result) => result.lat === lat && result.lon === lon))
      results.push(
        area === undefined ? { lat, lon, label } : { lat, lon, label, area },
      );
    if (results.length === 3) break;
  }
  return results;
}

const abortError = () => new DOMException("Поиск отменён", "AbortError");
function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}
function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    checkAbort(signal);
    const abort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

type LookupOptions = {
  fetcher?: (url: string, options?: RequestInit) => Promise<Response>;
  now?: () => number;
  wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  endpoint?: string;
};

/** Per mounted account workspace: no cross-account or persistent address cache. */
export function createPlaceLookup(options: LookupOptions = {}) {
  const cache = new Map<string, MapSearchResult[]>();
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? waitFor;
  const endpoint = options.endpoint || "https://photon.komoot.io/api/";
  let nextAllowedAt = 0;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    peek(query: string) {
      return cache.get(queryKey(query));
    },
    search(query: string, signal?: AbortSignal): Promise<MapSearchResult[]> {
      const key = queryKey(query);
      const task = queue.then(async () => {
        checkAbort(signal);
        const cached = cache.get(key);
        if (cached) return cached;
        const clean = normalized(query);
        if (!clean || clean.length > 300) return [];
        const delay = nextAllowedAt - now();
        if (delay > 0) await wait(delay, signal);
        checkAbort(signal);
        nextAllowedAt = now() + 1100;
        const url = new URL(endpoint);
        if (
          url.protocol !== "https:" &&
          !(
            url.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(url.hostname)
          )
        )
          throw new Error("Адрес сервиса карты должен использовать HTTPS");
        url.searchParams.set("q", clean);
        url.searchParams.set("limit", "3");
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal?.addEventListener("abort", abort, { once: true });
        const timer = setTimeout(abort, 12000);
        try {
          const response = await fetcher(url.toString(), {
            signal: controller.signal,
            credentials: "omit",
          });
          if (!response.ok)
            throw new Error(
              "Поиск мест временно недоступен. Попробуйте позже.",
            );
          if (Number(response.headers.get("content-length")) > 300000)
            throw new Error("Сервис карты вернул слишком большой ответ");
          const data: unknown = await response.json();
          checkAbort(signal);
          if (
            !data ||
            typeof data !== "object" ||
            !("features" in data) ||
            !Array.isArray(data.features)
          )
            throw new Error(
              "Сервис карты вернул неожиданный ответ. Попробуйте позже.",
            );
          const result = parsePhotonResults(data);
          cache.set(key, result);
          return result;
        } catch (error) {
          if (signal?.aborted) throw abortError();
          if (error instanceof DOMException && error.name === "AbortError")
            throw new Error(
              "Поиск места занял слишком долго. Попробуйте позже.",
            );
          throw error;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        }
      });
      queue = task.catch(() => undefined);
      return task;
    },
  };
}
