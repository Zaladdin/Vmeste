/**
 * What happens in one city on one day across all trips: who arrives, who
 * leaves, who is there, where they stay and what is planned. Days are the
 * events' own local dates (the city's clock), times stay in each event's IANA
 * zone, and order uses real instants.
 */
import { instantOf, type Trip, type TripEvent } from "./model";
import { routeOfTitle } from "./itinerary";
import { cityInText, type CityRef, type CityResolver } from "./cities";
import type { PeopleDirectory } from "./people-directory";

export interface PersonRef {
  key: string;
  name: string;
}
/** Who a trip member is; by default the member of that trip. */
export type PersonOf = (tripId: string, memberId: string) => PersonRef;

export interface CityMove {
  tripId: string;
  tripTitle: string;
  event: TripEvent;
  from: CityRef;
  to: CityRef;
  departDay: string;
  departTime: string;
  departZone: string;
  departAt: number;
  arriveDay: string;
  arriveTime?: string;
  arriveZone?: string;
  arriveAt: number;
  people: PersonRef[];
}

export interface CityPlace {
  tripId: string;
  tripTitle: string;
  event: TripEvent;
  city: CityRef;
  /** City taken from the last arrival before it, not named in the event. */
  inferred: boolean;
  firstDay: string;
  lastDay: string;
  at: number;
  /** End instant; equals `at` without an end. */
  end: number;
  people: PersonRef[];
}

interface Presence {
  person: PersonRef;
  city: CityRef;
  from: string;
  to: string;
}

/** A stay or activity without a known city. */
export type UnplacedEvent = Omit<CityPlace, "city" | "inferred">;

export interface CityIndex {
  moves: CityMove[];
  places: CityPlace[];
  /** Stays and activities whose city could not be told; still on the schedule. */
  unplaced: UnplacedEvent[];
  presence: Presence[];
}

export interface CitySummary {
  city: CityRef;
  /** Spellings seen in the trips, display name first. */
  spellings: string[];
  firstDay: string;
  lastDay: string;
  days: string[];
  people: number;
}

export interface CityDay {
  arrivals: CityMove[];
  departures: CityMove[];
  present: PersonRef[];
  stays: CityPlace[];
  events: CityPlace[];
}

const memberOf =
  (trips: readonly Trip[]): PersonOf =>
  (tripId, memberId) => ({
    key: `${tripId}:${memberId}`,
    name:
      trips
        .find((trip) => trip.id === tripId)
        ?.members.find((m) => m.id === memberId)?.name ?? memberId,
  });

/** One person across trips: the directory profile a trip member belongs to. */
export function directoryPersonOf(
  directory: PeopleDirectory,
  trips: readonly Trip[],
): PersonOf {
  const byLink = new Map<string, PersonRef>();
  for (const profile of directory.people)
    for (const link of profile.links)
      byLink.set(`${link.tripId}\u0000${link.memberId}`, {
        key: profile.id,
        name: profile.name,
      });
  const fallback = memberOf(trips);
  return (tripId, memberId) =>
    byLink.get(`${tripId}\u0000${memberId}`) ?? fallback(tripId, memberId);
}

function uniquePeople(people: PersonRef[]): PersonRef[] {
  const seen = new Map<string, PersonRef>();
  for (const person of people)
    if (!seen.has(person.key)) seen.set(person.key, person);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

const isMove = (event: TripEvent) =>
  event.kind === "flight" || event.kind === "transport";

function startOf(event: TripEvent): number | null {
  try {
    return instantOf(`${event.date}T${event.time}`, event.timeZone);
  } catch {
    return null;
  }
}

function endOf(event: TripEvent, start: number): number {
  if (!event.endLocal || !event.endTimeZone) return start;
  try {
    return Math.max(start, instantOf(event.endLocal, event.endTimeZone));
  } catch {
    return start;
  }
}

function moveOf(
  trip: Trip,
  event: TripEvent,
  resolver: CityResolver,
  personOf: PersonOf,
): CityMove | null {
  const route = routeOfTitle(event.title);
  const departAt = startOf(event);
  if (!route || departAt === null) return null;
  const from = resolver.resolve(route.from);
  const to = resolver.resolve(route.to);
  if (!from || !to) return null;
  let arriveAt = departAt;
  if (event.endLocal && event.endTimeZone)
    try {
      arriveAt = instantOf(event.endLocal, event.endTimeZone);
    } catch {
      return null;
    }
  return {
    tripId: trip.id,
    tripTitle: trip.title,
    event,
    from,
    to,
    departDay: event.date,
    departTime: event.time,
    departZone: event.timeZone,
    departAt,
    arriveDay: event.endLocal?.slice(0, 10) ?? event.date,
    arriveTime: event.endLocal?.slice(11),
    arriveZone: event.endTimeZone,
    arriveAt,
    people: uniquePeople(event.memberIds.map((id) => personOf(trip.id, id))),
  };
}

function placesOf(
  trip: Trip,
  moves: CityMove[],
  resolver: CityResolver,
  personOf: PersonOf,
  seen: string[],
): { places: CityPlace[]; unplaced: UnplacedEvent[] } {
  const places: CityPlace[] = [];
  const unplaced: UnplacedEvent[] = [];
  for (const event of trip.events) {
    if (isMove(event)) continue;
    const at = startOf(event);
    if (at === null) continue;
    const named = cityInText(
      `${event.location} ${event.title}`,
      resolver,
      seen,
    );
    const shares = (move: CityMove) =>
      !event.memberIds.length ||
      move.event.memberIds.some((id) => event.memberIds.includes(id));
    const last = named
      ? undefined
      : moves.filter((m) => m.arriveAt <= at && shares(m)).at(-1);
    const city = named ?? last?.to;
    const item = {
      tripId: trip.id,
      tripTitle: trip.title,
      event,
      firstDay: event.date,
      lastDay:
        event.endLocal && event.endLocal.slice(0, 10) > event.date
          ? event.endLocal.slice(0, 10)
          : event.date,
      at,
      end: endOf(event, at),
      people: uniquePeople(event.memberIds.map((id) => personOf(trip.id, id))),
    };
    if (city) places.push({ ...item, city, inferred: !named });
    else unplaced.push(item);
  }
  return { places, unplaced };
}

/** Where each member is between moves: from one arrival to the next departure. */
function presenceOf(
  trip: Trip,
  moves: CityMove[],
  places: CityPlace[],
  personOf: PersonOf,
): Presence[] {
  const presence: Presence[] = [];
  for (const member of trip.members) {
    const person = personOf(trip.id, member.id);
    const own = moves.filter((m) => m.event.memberIds.includes(member.id));
    if (own.length) {
      presence.push({
        person,
        city: own[0].from,
        from:
          trip.startDate < own[0].departDay ? trip.startDate : own[0].departDay,
        to: own[0].departDay,
      });
      own.forEach((move, index) => {
        const next = own[index + 1];
        const to = next?.departDay ?? trip.endDate;
        presence.push({
          person,
          city: move.to,
          from: move.arriveDay,
          to: to < move.arriveDay ? move.arriveDay : to,
        });
      });
    }
    for (const place of places)
      if (
        place.event.kind === "stay" &&
        place.event.memberIds.includes(member.id)
      )
        presence.push({
          person,
          city: place.city,
          from: place.firstDay,
          to: place.lastDay,
        });
  }
  return presence;
}

/** All moves, places and stays of the trips, each with its city. */
export function buildCityIndex(
  trips: readonly Trip[],
  resolver: CityResolver,
  personOf: PersonOf = memberOf(trips),
): CityIndex {
  const index: CityIndex = {
    moves: [],
    places: [],
    unplaced: [],
    presence: [],
  };
  const allMoves = trips.flatMap((trip) =>
    trip.events.flatMap((event) => {
      const move = isMove(event)
        ? moveOf(trip, event, resolver, personOf)
        : null;
      return move ? [move] : [];
    }),
  );
  const seen = allMoves.flatMap((move) => {
    const route = routeOfTitle(move.event.title);
    return route ? [route.from, route.to] : [];
  });
  for (const trip of trips) {
    const moves = allMoves
      .filter((move) => move.tripId === trip.id)
      .sort((a, b) => a.departAt - b.departAt);
    const { places, unplaced } = placesOf(
      trip,
      moves,
      resolver,
      personOf,
      seen,
    );
    index.unplaced.push(...unplaced);
    index.moves.push(...moves);
    index.places.push(...places);
    index.presence.push(...presenceOf(trip, moves, places, personOf));
  }
  return index;
}

function* daysBetween(from: string, to: string): Generator<string> {
  const day = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  for (let i = 0; day <= last && i < 400; i++) {
    yield day.toISOString().slice(0, 10);
    day.setUTCDate(day.getUTCDate() + 1);
  }
}

/** Every city of the index with its days, busiest first. */
export function listCities(index: CityIndex): CitySummary[] {
  const cities = new Map<
    string,
    {
      city: CityRef;
      spellings: Set<string>;
      days: Set<string>;
      people: Set<string>;
    }
  >();
  const touch = (city: CityRef, spelling?: string) => {
    let entry = cities.get(city.key);
    if (!entry) {
      entry = {
        city,
        spellings: new Set(),
        days: new Set(),
        people: new Set(),
      };
      cities.set(city.key, entry);
    }
    if (spelling) entry.spellings.add(spelling);
    return entry;
  };
  for (const move of index.moves) {
    const route = routeOfTitle(move.event.title);
    touch(move.from, route?.from).days.add(move.departDay);
    touch(move.to, route?.to).days.add(move.arriveDay);
    for (const person of move.people) {
      touch(move.from).people.add(person.key);
      touch(move.to).people.add(person.key);
    }
  }
  for (const place of index.places) {
    const entry = touch(place.city);
    for (const day of daysBetween(place.firstDay, place.lastDay))
      entry.days.add(day);
    for (const person of place.people) entry.people.add(person.key);
  }
  for (const stay of index.presence) {
    const entry = touch(stay.city);
    for (const day of daysBetween(stay.from, stay.to)) entry.days.add(day);
    entry.people.add(stay.person.key);
  }
  return [...cities.values()]
    .map(({ city, spellings, days, people }) => {
      const sorted = [...days].sort();
      return {
        city,
        spellings: [
          city.name,
          ...[...spellings]
            .filter((s) => s !== city.name)
            .sort((a, b) => a.localeCompare(b, "ru")),
        ],
        firstDay: sorted[0],
        lastDay: sorted.at(-1)!,
        days: sorted,
        people: people.size,
      };
    })
    .filter((summary) => summary.days.length)
    .sort(
      (a, b) =>
        b.people - a.people ||
        a.firstDay.localeCompare(b.firstDay) ||
        a.city.name.localeCompare(b.city.name, "ru"),
    );
}

/** One city on one local day. */
export function cityDay(
  index: CityIndex,
  cityKey: string,
  day: string,
): CityDay {
  const arrivals = index.moves
    .filter((m) => m.to.key === cityKey && m.arriveDay === day)
    .sort((a, b) => a.arriveAt - b.arriveAt);
  const departures = index.moves
    .filter((m) => m.from.key === cityKey && m.departDay === day)
    .sort((a, b) => a.departAt - b.departAt);
  const inCity = index.places.filter(
    (p) => p.city.key === cityKey && p.firstDay <= day && day <= p.lastDay,
  );
  const byTime = (a: CityPlace, b: CityPlace) => a.at - b.at;
  return {
    arrivals,
    departures,
    present: uniquePeople(
      index.presence
        .filter((p) => p.city.key === cityKey && p.from <= day && day <= p.to)
        .map((p) => p.person),
    ),
    stays: inCity.filter((p) => p.event.kind === "stay").sort(byTime),
    events: inCity.filter((p) => p.event.kind === "activity").sort(byTime),
  };
}
