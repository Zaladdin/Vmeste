import {
  createCityResolver,
  EMPTY_CITY_DIRECTORY,
  spellingKey,
} from "./cities";
import { routeOfTitle } from "./itinerary";
import type { TripEvent } from "./model";
import { ZONE_CITIES, zoneOffset } from "./time-zones";

/** Built-in cities whose zone is named after another city. */
const ZONE_BY_CITY: Record<string, string> = {
  Гянджа: "Asia/Baku",
  Нахичевань: "Asia/Baku",
  Анкара: "Europe/Istanbul",
  Анталья: "Europe/Istanbul",
  Измир: "Europe/Istanbul",
  Батуми: "Asia/Tbilisi",
  "Санкт-Петербург": "Europe/Moscow",
  Казань: "Europe/Moscow",
  Сочи: "Europe/Moscow",
  Астана: "Asia/Almaty",
  "Абу-Даби": "Asia/Dubai",
  "Тель-Авив": "Asia/Jerusalem",
  Мюнхен: "Europe/Berlin",
  Франкфурт: "Europe/Berlin",
  Кёльн: "Europe/Berlin",
  Женева: "Europe/Zurich",
  Милан: "Europe/Rome",
  Флоренция: "Europe/Rome",
  Венеция: "Europe/Rome",
  Барселона: "Europe/Madrid",
  Шанхай: "Asia/Shanghai",
  Гуанчжоу: "Asia/Shanghai",
  // Tickets to Urumqi show Beijing time.
  Урумчи: "Asia/Shanghai",
  Сиань: "Asia/Shanghai",
  Чэнду: "Asia/Shanghai",
  Ханчжоу: "Asia/Shanghai",
};

const zoneByKey = new Map<string, string>([
  ...Object.entries(ZONE_CITIES).map(
    ([zone, city]) => [spellingKey(city), zone] as const,
  ),
  ...Object.entries(ZONE_BY_CITY).map(
    ([city, zone]) => [spellingKey(city), zone] as const,
  ),
]);
const cities = createCityResolver(EMPTY_CITY_DIRECTORY);

/** The time zone of a known city ("Рим, Италия", "FCO"), or undefined. */
export function zoneOfPlace(place: string): string | undefined {
  for (const name of [place, place.split(",")[0]]) {
    const city = cities.resolve(name);
    const zone = city && zoneByKey.get(spellingKey(city.name));
    if (zone) return zone;
  }
  return undefined;
}

export interface EventZones {
  /** Empty when the person has to choose. */
  start: string;
  end: string;
}

/**
 * Zones to suggest for an event. Ticket times are local at each end, so a
 * flight never falls back to the trip's zone: an unknown city stays empty.
 */
export function eventZones(
  kind: TripEvent["kind"],
  title: string,
  tripZone: string,
): EventZones {
  if (kind !== "flight" && kind !== "transport")
    return { start: tripZone, end: tripZone };
  const route = routeZones(title);
  const fallback = kind === "flight" ? "" : tripZone;
  return { start: route.start ?? fallback, end: route.end ?? fallback };
}

function routeZones(title: string): Partial<EventZones> {
  const route = routeOfTitle(title);
  return route
    ? { start: zoneOfPlace(route.from), end: zoneOfPlace(route.to) }
    : {};
}

/**
 * Zones from the route when the chosen ones show another clock that day, e.g.
 * a flight from Baku saved in Istanbul time; null when nothing needs fixing.
 */
export function routeZoneFix(
  title: string,
  chosen: EventZones,
  day: string,
): EventZones | null {
  const route = routeZones(title);
  const noon = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(noon.getTime())) return null;
  const differs = (zone: string, known?: string) =>
    !!zone && !!known && zoneOffset(zone, noon) !== zoneOffset(known, noon);
  if (!differs(chosen.start, route.start) && !differs(chosen.end, route.end))
    return null;
  return {
    start: route.start ?? chosen.start,
    end: route.end ?? chosen.end,
  };
}
