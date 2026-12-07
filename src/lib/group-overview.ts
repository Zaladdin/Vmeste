/**
 * The group at a glance: who travels on the same flight or train, who stays
 * in the same hotel, and schedule problems per person. Built on the city
 * index, so a person is one profile across trips and moments are real
 * instants. Nothing here changes a plan.
 */
import { spellingKey, type CityRef } from "./cities";
import type {
  CityIndex,
  CityMove,
  CityPlace,
  PersonRef,
  UnplacedEvent,
} from "./city-overview";

type Scheduled = CityPlace | UnplacedEvent;

export interface TravelGroup {
  key: string;
  from: CityRef;
  to: CityRef;
  departAt: number;
  departDay: string;
  departTime: string;
  departZone: string;
  arriveTime?: string;
  arriveZone?: string;
  titles: string[];
  tripIds: string[];
  people: PersonRef[];
}

export interface StayGuest {
  person: PersonRef;
  firstDay: string;
  lastDay: string;
}

export interface StayGroup {
  key: string;
  title: string;
  location: string;
  city: CityRef;
  guests: StayGuest[];
  /** At least two different people there on the same night. */
  together: boolean;
  tripIds: string[];
}

export type ConflictKind =
  "activity-overlap" | "other-city" | "move-overlap" | "double-stay";

export interface GroupConflict {
  kind: ConflictKind;
  person: PersonRef;
  message: string;
  day: string;
  eventIds: string[];
  tripIds: string[];
}

export interface GroupOverview {
  travel: TravelGroup[];
  stays: StayGroup[];
  conflicts: GroupConflict[];
}

const byName = (a: PersonRef, b: PersonRef) =>
  a.name.localeCompare(b.name, "ru");

function mergePeople(lists: PersonRef[][]): PersonRef[] {
  const seen = new Map<string, PersonRef>();
  for (const person of lists.flat())
    if (!seen.has(person.key)) seen.set(person.key, person);
  return [...seen.values()].sort(byName);
}

const uniq = (values: string[]) => [...new Set(values)];

/**
 * Tickets of one departure: the same event, or separately booked tickets with
 * the same route and the same departure moment.
 */
export function travelGroups(index: CityIndex): TravelGroup[] {
  const groups = new Map<string, CityMove[]>();
  for (const move of index.moves) {
    const key = `${move.from.key}|${move.to.key}|${move.departAt}`;
    groups.set(key, [...(groups.get(key) ?? []), move]);
  }
  return [...groups.entries()]
    .map(([key, moves]) => {
      const first = moves[0];
      return {
        key,
        from: first.from,
        to: first.to,
        departAt: first.departAt,
        departDay: first.departDay,
        departTime: first.departTime,
        departZone: first.departZone,
        arriveTime: moves.find((m) => m.arriveTime)?.arriveTime,
        arriveZone: moves.find((m) => m.arriveZone)?.arriveZone,
        titles: uniq(moves.map((m) => m.event.title)),
        tripIds: uniq(moves.map((m) => m.tripId)),
        people: mergePeople(moves.map((m) => m.people)),
      };
    })
    .sort((a, b) => a.departAt - b.departAt);
}

/** Same hotel: same address in one city, or the same name without one. */
function hotelKey(place: Scheduled): string {
  const address = spellingKey(place.event.location);
  return `${"city" in place ? place.city.key : "?"}|${address ? `at:${address}` : `name:${spellingKey(place.event.title)}`}`;
}

function guestsTogether(guests: StayGuest[]): boolean {
  for (let i = 0; i < guests.length; i++)
    for (let j = i + 1; j < guests.length; j++) {
      const a = guests[i];
      const b = guests[j];
      if (
        a.person.key !== b.person.key &&
        a.firstDay < b.lastDay &&
        b.firstDay < a.lastDay
      )
        return true;
    }
  return false;
}

export function stayGroups(index: CityIndex): StayGroup[] {
  const groups = new Map<string, CityPlace[]>();
  for (const place of index.places) {
    if (place.event.kind !== "stay") continue;
    const key = hotelKey(place);
    groups.set(key, [...(groups.get(key) ?? []), place]);
  }
  return [...groups.entries()]
    .map(([key, places]) => {
      const guests = places
        .flatMap((place) =>
          place.people.map((person) => ({
            person,
            firstDay: place.firstDay,
            lastDay: place.lastDay,
          })),
        )
        .sort(
          (a, b) =>
            a.firstDay.localeCompare(b.firstDay) || byName(a.person, b.person),
        );
      return {
        key,
        title: places[0].event.title,
        location: places[0].event.location,
        city: places[0].city,
        guests,
        together: guestsTogether(guests),
        tripIds: uniq(places.map((p) => p.tripId)),
      };
    })
    .sort(
      (a, b) =>
        Number(b.together) - Number(a.together) ||
        (a.guests[0]?.firstDay ?? "").localeCompare(
          b.guests[0]?.firstDay ?? "",
        ),
    );
}

const has = (people: PersonRef[], person: PersonRef) =>
  people.some((p) => p.key === person.key);

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < Math.max(bEnd, bStart + 1) && bStart < Math.max(aEnd, aStart + 1);

function personConflicts(index: CityIndex, person: PersonRef): GroupConflict[] {
  const conflicts: GroupConflict[] = [];
  const add = (
    kind: ConflictKind,
    message: string,
    day: string,
    items: (Scheduled | CityMove)[],
  ) =>
    conflicts.push({
      kind,
      person,
      message,
      day,
      eventIds: items.map((item) => item.event.id),
      tripIds: uniq(items.map((item) => item.tripId)),
    });

  const scheduled: Scheduled[] = [...index.places, ...index.unplaced];
  const activities = scheduled
    .filter((p) => p.event.kind === "activity" && has(p.people, person))
    .sort((a, b) => a.at - b.at);
  for (let i = 0; i < activities.length; i++)
    for (let j = i + 1; j < activities.length; j++) {
      const a = activities[i];
      const b = activities[j];
      if (overlaps(a.at, a.end, b.at, b.end))
        add(
          "activity-overlap",
          `«${a.event.title}» и «${b.event.title}» в одно время.`,
          a.firstDay,
          [a, b],
        );
    }

  const presence = index.presence.filter((p) => p.person.key === person.key);
  for (const activity of index.places) {
    if (
      activity.event.kind !== "activity" ||
      activity.inferred ||
      !has(activity.people, person)
    )
      continue;
    const cities = presence.filter(
      (p) => p.from <= activity.firstDay && activity.firstDay <= p.to,
    );
    if (cities.length && !cities.some((p) => p.city.key === activity.city.key))
      add(
        "other-city",
        `«${activity.event.title}» в городе ${activity.city.name}, а по плану в этот день — ${uniq(cities.map((p) => p.city.name)).join(", ")}.`,
        activity.firstDay,
        [activity],
      );
  }

  const moves = index.moves
    .filter((m) => has(m.people, person))
    .sort((a, b) => a.departAt - b.departAt);
  for (let i = 1; i < moves.length; i++) {
    const prev = moves[i - 1];
    const next = moves[i];
    if (prev.departAt === next.departAt && prev.from.key === next.from.key)
      continue;
    if (next.departAt < prev.arriveAt)
      add(
        "move-overlap",
        `«${next.event.title}» начинается раньше, чем заканчивается «${prev.event.title}».`,
        next.departDay,
        [prev, next],
      );
  }

  const stays = scheduled
    .filter((p) => p.event.kind === "stay" && has(p.people, person))
    .sort((a, b) => a.at - b.at);
  for (let i = 0; i < stays.length; i++)
    for (let j = i + 1; j < stays.length; j++) {
      const a = stays[i];
      const b = stays[j];
      if (hotelKey(a) !== hotelKey(b) && a.at < b.end && b.at < a.end)
        add(
          "double-stay",
          `Два проживания одновременно: «${a.event.title}» и «${b.event.title}».`,
          b.firstDay,
          [a, b],
        );
    }
  return conflicts;
}

export function groupConflicts(index: CityIndex): GroupConflict[] {
  const people = mergePeople([
    ...index.moves.map((m) => m.people),
    ...index.places.map((p) => p.people),
    ...index.unplaced.map((p) => p.people),
  ]);
  return people
    .flatMap((person) => personConflicts(index, person))
    .sort((a, b) => a.day.localeCompare(b.day) || byName(a.person, b.person));
}

export function buildGroupOverview(index: CityIndex): GroupOverview {
  return {
    travel: travelGroups(index),
    stays: stayGroups(index),
    conflicts: groupConflicts(index),
  };
}
