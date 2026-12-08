/**
 * A person's chronological itinerary across trips, built from real events.
 *
 * Moments are compared as instants (UTC) from each event's own IANA zone,
 * never as local strings. Problems are reported as warnings; nothing here
 * changes the plan.
 */
import { instantOf, type Trip, type TripEvent } from "./model";
import type { MemberLink } from "./people-directory";

/** Shorter changes between two flights in one city are flagged. */
export const MIN_CONNECTION_MINUTES = 60;
const MINUTE = 60_000;

export interface ItineraryItem {
  tripId: string;
  tripTitle: string;
  event: TripEvent;
  start: number;
  end: number;
  /** Origin and destination for flights and transfers, if the title names them. */
  from?: string;
  to?: string;
}

export type WarningKind =
  | "overlap"
  | "gap"
  | "short-connection"
  | "during-travel"
  | "double-stay"
  | "activity-overlap";

export interface ItineraryWarning {
  kind: WarningKind;
  message: string;
  eventIds: string[];
}

export interface Itinerary {
  items: ItineraryItem[];
  /** Cities in travel order; consecutive repeats collapsed, `null` marks a gap. */
  route: (string | null)[];
  warnings: ItineraryWarning[];
}

const SEPARATOR = /\s*(?:→|->|⟶|—|–|\s-\s)\s*/u;
const PREFIX =
  /^(?:перел[её]т|рейс|поезд|автобус|переезд|трансфер|паром|flight|train|bus)\s+/iu;

const ARROW = /\s*(?:→|->|⟶)\s*/u;
const BEFORE_DASH = /^.*\s[—–-]\s+/u;
/** ", Sun PhuQuoc Airways 9G2962" or ", рейс J2 077": a comma part that ends in a flight number. */
const CARRIER_TAIL =
  /,[^,]*(?:\b(?:[A-Z]\d|\d[A-Z]|[A-Z]{2})\s?\d{1,4}|(?:рейс|поезд|flight|train)\s+\S+)\s*$/iu;

/**
 * "Перелёт Баку → Стамбул" → { from: "Баку", to: "Стамбул" }. With an arrow,
 * anything before a dash is a flight or train number: "S7 2507 — Москва → Новосибирск".
 */
export function routeOfTitle(
  title: string,
): { from: string; to: string } | null {
  const clean = title.replace(PREFIX, "");
  const arrowed = clean.split(ARROW);
  const parts =
    arrowed.length === 2
      ? [arrowed[0].replace(BEFORE_DASH, ""), arrowed[1]]
      : clean.split(SEPARATOR);
  if (parts.length !== 2) return null;
  const [from, to] = parts.map((part) => part.replace(CARRIER_TAIL, "").trim());
  return from && to && from.length <= 80 && to.length <= 80
    ? { from, to }
    : null;
}

/** Case, diacritics and airport-code brackets do not make a different city. */
export function cityKey(city: string): string {
  return city
    .replace(/\([^)]*\)/gu, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("ru")
    .replace(/ё/gu, "е")
    .replace(/\s+/gu, " ")
    .trim();
}

const isMove = (event: TripEvent) =>
  event.kind === "flight" || event.kind === "transport";

function itemOf(trip: Trip, event: TripEvent): ItineraryItem | null {
  try {
    const start = instantOf(`${event.date}T${event.time}`, event.timeZone);
    const end =
      event.endLocal && event.endTimeZone
        ? instantOf(event.endLocal, event.endTimeZone)
        : start;
    const route = isMove(event) ? routeOfTitle(event.title) : null;
    return {
      tripId: trip.id,
      tripTitle: trip.title,
      event,
      start,
      end,
      ...(route ?? {}),
    };
  } catch {
    return null;
  }
}

function overlaps(a: ItineraryItem, b: ItineraryItem): boolean {
  return a.start < b.end && b.start < a.end;
}

function minutes(ms: number): string {
  const total = Math.round(ms / MINUTE);
  return total >= 60
    ? `${Math.floor(total / 60)} ч ${total % 60} мин`
    : `${total} мин`;
}

function moveWarnings(moves: ItineraryItem[]): ItineraryWarning[] {
  const warnings: ItineraryWarning[] = [];
  for (let i = 1; i < moves.length; i++) {
    const prev = moves[i - 1];
    const next = moves[i];
    const ids = [prev.event.id, next.event.id];
    if (next.start < prev.end) {
      warnings.push({
        kind: "overlap",
        message: `«${next.event.title}» начинается раньше, чем заканчивается «${prev.event.title}».`,
        eventIds: ids,
      });
      continue;
    }
    if (prev.to && next.from && cityKey(prev.to) !== cityKey(next.from)) {
      warnings.push({
        kind: "gap",
        message: `Разрыв маршрута: прибытие в ${prev.to}, следующий отъезд из ${next.from}. Нет переезда между ними?`,
        eventIds: ids,
      });
      continue;
    }
    const wait = next.start - prev.end;
    if (
      prev.event.kind === "flight" &&
      next.event.kind === "flight" &&
      wait < MIN_CONNECTION_MINUTES * MINUTE
    )
      warnings.push({
        kind: "short-connection",
        message: `Короткая пересадка: ${minutes(wait)} между «${prev.event.title}» и «${next.event.title}».`,
        eventIds: ids,
      });
  }
  return warnings;
}

function otherWarnings(items: ItineraryItem[]): ItineraryWarning[] {
  const warnings: ItineraryWarning[] = [];
  const moves = items.filter((item) => isMove(item.event));
  const stays = items.filter((item) => item.event.kind === "stay");
  for (const activity of items.filter((i) => i.event.kind === "activity"))
    for (const move of moves)
      if (
        move.end > move.start &&
        activity.start < move.end &&
        move.start < Math.max(activity.end, activity.start + 1)
      )
        warnings.push({
          kind: "during-travel",
          message: `«${activity.event.title}» совпадает по времени с «${move.event.title}».`,
          eventIds: [activity.event.id, move.event.id],
        });
  const activities = items.filter((i) => i.event.kind === "activity");
  for (let i = 0; i < activities.length; i++)
    for (let j = i + 1; j < activities.length; j++) {
      const [a, b] = [activities[i], activities[j]];
      if (
        a.start < Math.max(b.end, b.start + 1) &&
        b.start < Math.max(a.end, a.start + 1)
      )
        warnings.push({
          kind: "activity-overlap",
          message: `«${a.event.title}» и «${b.event.title}» в одно время.`,
          eventIds: [a.event.id, b.event.id],
        });
    }
  for (let i = 0; i < stays.length; i++)
    for (let j = i + 1; j < stays.length; j++)
      if (overlaps(stays[i], stays[j]))
        warnings.push({
          kind: "double-stay",
          message: `Два проживания одновременно: «${stays[i].event.title}» и «${stays[j].event.title}».`,
          eventIds: [stays[i].event.id, stays[j].event.id],
        });
  return warnings;
}

function routeOf(moves: ItineraryItem[]): (string | null)[] {
  const route: (string | null)[] = [];
  const last = () => route.at(-1);
  for (const move of moves) {
    if (!move.from || !move.to) {
      if (route.length && last() !== null) route.push(null);
      continue;
    }
    const tail = last();
    if (typeof tail !== "string" || cityKey(tail) !== cityKey(move.from)) {
      if (typeof tail === "string") route.push(null);
      route.push(move.from);
    }
    route.push(move.to);
  }
  while (route.at(-1) === null) route.pop();
  return route;
}

/** Everything a person takes part in, across the linked trip members. */
export function buildItinerary(
  links: readonly MemberLink[],
  trips: readonly Trip[],
): Itinerary {
  const items: ItineraryItem[] = [];
  for (const trip of trips) {
    const memberIds = new Set(
      links.filter((l) => l.tripId === trip.id).map((l) => l.memberId),
    );
    if (!memberIds.size) continue;
    for (const event of trip.events) {
      if (!event.memberIds.some((memberId) => memberIds.has(memberId)))
        continue;
      const item = itemOf(trip, event);
      if (item) items.push(item);
    }
  }
  items.sort((a, b) => a.start - b.start || a.end - b.end);
  const moves = items.filter((item) => isMove(item.event));
  return {
    items,
    route: routeOf(moves),
    warnings: [...moveWarnings(moves), ...otherWarnings(items)],
  };
}
