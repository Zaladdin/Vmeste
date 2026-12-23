/**
 * Bring the organizer's new plan into a friend's copy without losing what the
 * friend changed there. Three versions are compared: the organizer's plan the
 * copy was last updated to (`base`), the copy (`mine`) and the new plan
 * (`theirs`). A field only one side changed takes that side's value.
 */
import { canonicalJson } from "./canonical";
import { parseTrip, type Trip, type TripEvent } from "./model";

type Member = Trip["members"][number];
type Schedule = Pick<
  TripEvent,
  "date" | "time" | "timeZone" | "endLocal" | "endTimeZone"
>;

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const MAX_DAYS = 365;
const daysBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000;
const byId = <T extends { id: string }>(items: T[]) =>
  new Map(items.map((item) => [item.id, item]));

/** `both`: whose value stays when the two sides changed the same field. */
function pick<T>(base: T, mine: T, theirs: T, both: "mine" | "theirs"): T {
  if (same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  return both === "mine" ? mine : theirs;
}

/** People marked on an event: marks added on both sides are all kept. */
function mergePeople(
  base: string[] | undefined,
  mine: string[],
  theirs: string[],
): string[] {
  // An empty list means everyone, so it cannot be combined with names.
  if (!base?.length || !mine.length || !theirs.length)
    return pick(base, mine, theirs, "theirs") ?? theirs;
  const added = mine.filter((id) => !base.includes(id) && !theirs.includes(id));
  const removed = base.filter((id) => !mine.includes(id));
  const people = [...theirs.filter((id) => !removed.includes(id)), ...added];
  return people.length ? people : theirs;
}

function schedule(event?: TripEvent): Schedule | undefined {
  if (!event) return undefined;
  const { date, time, timeZone, endLocal, endTimeZone } = event;
  return {
    date,
    time,
    timeZone,
    ...(endLocal ? { endLocal } : {}),
    ...(endTimeZone ? { endTimeZone } : {}),
  };
}

/** The organizer knows the schedule best; own notes are never replaced. */
function mergeEvent(
  base: TripEvent | undefined,
  mine: TripEvent,
  theirs: TripEvent,
): TripEvent {
  // No price is a value too: one that was removed must not come back.
  const price = pick(base?.price, mine.price, theirs.price, "theirs");
  return {
    id: theirs.id,
    kind: pick(base?.kind, mine.kind, theirs.kind, "theirs") ?? theirs.kind,
    title:
      pick(base?.title, mine.title, theirs.title, "theirs") ?? theirs.title,
    // Start, end and zones only make sense together: never mix two versions.
    ...(pick(schedule(base), schedule(mine), schedule(theirs), "theirs") ??
      (schedule(theirs) as Schedule)),
    location:
      pick(base?.location, mine.location, theirs.location, "theirs") ??
      theirs.location,
    details:
      pick(base?.details, mine.details, theirs.details, "mine") ?? mine.details,
    memberIds: mergePeople(base?.memberIds, mine.memberIds, theirs.memberIds),
    ...(price ? { price } : {}),
  };
}

function mergeEvents(base: Trip, mine: Trip, theirs: Trip): TripEvent[] {
  const old = byId(base.events);
  const own = byId(mine.events);
  const shared = byId(theirs.events);
  const merged = theirs.events.flatMap((event) => {
    const copy = own.get(event.id);
    if (copy) return [mergeEvent(old.get(event.id), copy, event)];
    // Not in the copy: new from the organizer, or removed there on purpose.
    return old.has(event.id) ? [] : [event];
  });
  // An event the organizer removed stays only if its content was edited here.
  const content = (event?: TripEvent) => event && { ...event, memberIds: [] };
  const kept = mine.events.filter(
    (event) =>
      !shared.has(event.id) &&
      !same(content(old.get(event.id)), content(event)),
  );
  return [...merged, ...kept];
}

function mergeMembers(
  base: Trip,
  mine: Trip,
  theirs: Trip,
  used: Set<string>,
): Member[] {
  const old = byId(base.members);
  const own = byId(mine.members);
  const shared = byId(theirs.members);
  const merged = theirs.members.flatMap((person) => {
    const copy = own.get(person.id);
    if (copy)
      return [
        {
          id: person.id,
          name:
            pick(old.get(person.id)?.name, copy.name, person.name, "theirs") ??
            person.name,
        },
      ];
    return old.has(person.id) && !used.has(person.id) ? [] : [person];
  });
  const kept = mine.members.filter(
    (person) =>
      !shared.has(person.id) && (!old.has(person.id) || used.has(person.id)),
  );
  return [...merged, ...kept];
}

/** Throws when the two versions cannot make a valid trip together. */
export function mergePlan(base: Trip, mine: Trip, theirs: Trip): Trip {
  const events = mergeEvents(base, mine, theirs);
  const used = new Set([
    ...events.flatMap((event) => event.memberIds),
    ...(mine.expenses ?? []).flatMap((expense) => [
      expense.paidBy,
      ...expense.splitAmong,
    ]),
  ]);
  const field = <K extends "destination" | "timeZone">(key: K) =>
    pick(base[key], mine[key], theirs[key], "theirs");
  const range = (trip: Trip) => [trip.startDate, trip.endDate];
  const [start, end] = pick(range(base), range(mine), range(theirs), "theirs");
  // An event kept from the copy may lie outside the organizer's new dates.
  const days = events.map((event) => event.date);
  const shared = new Set(theirs.events.map((event) => event.id));
  const far = events.find(
    (event) =>
      !shared.has(event.id) &&
      (daysBetween(event.date, end) > MAX_DAYS ||
        daysBetween(start, event.date) > MAX_DAYS),
  );
  if (far)
    throw new Error(
      `Ваше событие «${far.title}» слишком далеко от новых дат поездки. Удалите его из своего плана, и изменения придут сами.`,
    );
  return parseTrip({
    ...mine,
    title: pick(base.title, mine.title, theirs.title, "mine"),
    destination: field("destination"),
    timeZone: field("timeZone"),
    startDate: [start, ...days].sort()[0],
    endDate: [end, ...days].sort().at(-1),
    members: mergeMembers(base, mine, theirs, used),
    events,
  });
}

/** The copy, marked as updated to the plan now in the room. */
export function followPlan(
  copy: Trip,
  room: { id: string; revision: number; trip: Trip },
): Trip {
  const {
    revision: _revision,
    expenses: _expenses,
    followed: _followed,
    ...plan
  } = room.trip;
  return {
    ...copy,
    followed: { roomId: room.id, revision: room.revision, plan },
  };
}

/**
 * A stand-in for an unknown base: the copy's part of the shared plan. Merging
 * over it takes all of the organizer's plan and keeps only what was added.
 */
export function presumedBase(mine: Trip, theirs: Trip): Trip {
  const events = new Set(theirs.events.map((event) => event.id));
  const members = new Set(theirs.members.map((person) => person.id));
  return {
    ...mine,
    events: mine.events.filter((event) => events.has(event.id)),
    members: mine.members.filter((person) => members.has(person.id)),
  };
}
