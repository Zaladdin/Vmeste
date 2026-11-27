import type { Trip } from "./model";

/** Per-trip "who am I" and whether only my events are shown. */
export interface SelfChoice {
  memberId?: string;
  onlyMine: boolean;
}

const SELF_NAMES = new Set(["вы", "я", "me", "you"]);

/**
 * The participant who is "me": the saved choice if that person still exists,
 * otherwise the default "Вы"/"Я" participant that new trips start with.
 */
export function selfMember(trip: Trip, saved?: string): string | undefined {
  if (saved && trip.members.some((member) => member.id === saved)) return saved;
  return trip.members.find((member) =>
    SELF_NAMES.has(member.name.trim().toLocaleLowerCase("ru")),
  )?.id;
}

/**
 * Only events with me among the participants, plus events with nobody marked:
 * those are treated as shared by everyone (e.g. a group dinner).
 */
export function onlyMyEvents(trip: Trip, memberId: string): Trip {
  return {
    ...trip,
    events: trip.events.filter(
      (event) =>
        event.memberIds.length === 0 || event.memberIds.includes(memberId),
    ),
  };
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
