import type { Trip } from "./model";

/** Per-trip "who am I" and whether only my events are shown. */
export interface SelfChoice {
  memberId?: string;
  onlyMine: boolean;
}

const SELF_NAMES = new Set(["вы", "я", "me", "you"]);
export const isSelfName = (name: string): boolean =>
  SELF_NAMES.has(name.trim().toLocaleLowerCase("ru"));

/**
 * The participant who is "me": the saved choice if that person still exists,
 * otherwise the default "Вы"/"Я" participant that new trips start with.
 */
export function selfMember(trip: Trip, saved?: string): string | undefined {
  if (saved && trip.members.some((member) => member.id === saved)) return saved;
  return trip.members.find((member) => isSelfName(member.name))?.id;
}

/**
 * Only events with me among the participants, plus events with nobody marked:
 * those are treated as shared by everyone (e.g. a group dinner).
 */
export function onlyMyEvents(trip: Trip, memberId: string): Trip {
  return { ...trip, events: eventsForMember(trip, memberId) };
}

/** A person's events: those they are marked in and the shared ones. */
export function eventsForMember(trip: Trip, memberId: string): Trip["events"] {
  return trip.events.filter(
    (event) =>
      event.memberIds.length === 0 || event.memberIds.includes(memberId),
  );
}

/** Saved choices come from storage; anything malformed means "not chosen". */
export function parseSelfChoice(value: unknown): SelfChoice {
  if (typeof value !== "object" || value === null) return { onlyMine: false };
  const { memberId, onlyMine } = value as Record<string, unknown>;
  return {
    ...(typeof memberId === "string" && memberId.length <= 100
      ? { memberId }
      : {}),
    onlyMine: onlyMine === true,
  };
}

/** Whether the person can be taken off this event without making it shared. */
export function canLeaveEvent(event: Trip["events"][number], memberId: string) {
  return !(event.memberIds.length === 1 && event.memberIds[0] === memberId);
}

/**
 * Marks the person in exactly the chosen events among those that have
 * participants. Shared events stay shared, and an event never loses its last
 * person, which would quietly make it shared by everyone.
 */
export function setMemberEvents(
  trip: Trip,
  memberId: string,
  chosen: string[],
): Trip {
  const wanted = new Set(chosen);
  return {
    ...trip,
    events: trip.events.map((event) => {
      if (!event.memberIds.length) return event;
      const has = event.memberIds.includes(memberId);
      if (wanted.has(event.id) && !has)
        return { ...event, memberIds: [...event.memberIds, memberId] };
      if (!wanted.has(event.id) && has && canLeaveEvent(event, memberId))
        return {
          ...event,
          memberIds: event.memberIds.filter((id) => id !== memberId),
        };
      return event;
    }),
  };
}
