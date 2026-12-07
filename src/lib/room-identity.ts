/**
 * "Is this you?" inside a shared room: which person of the plan the current
 * account may be, and how sure the match is. Suggestions only; linking needs
 * the organizer's confirmation on the server.
 */
import { compareLevels, matchPeople, type MatchResult } from "./person-match";
import type { TripRoom } from "./room-client";

export interface SelfSuggestion extends MatchResult {
  personId: string;
  name: string;
}

export type SelfStatus =
  | { kind: "owner" }
  | { kind: "linked"; personId: string; name: string }
  | { kind: "pending"; personId: string; name: string }
  | { kind: "open" };

function personName(room: TripRoom, personId: string): string {
  return room.trip.members.find((p) => p.id === personId)?.name ?? personId;
}

export function selfStatus(room: TripRoom, userId: string): SelfStatus {
  const link = room.links.find((item) => item.user_id === userId);
  if (link)
    return {
      kind: "linked",
      personId: link.person_id,
      name: personName(room, link.person_id),
    };
  if (room.owner_id === userId) return { kind: "owner" };
  const claim = room.claims?.find((item) => item.user_id === userId);
  return claim
    ? {
        kind: "pending",
        personId: claim.person_id,
        name: personName(room, claim.person_id),
      }
    : { kind: "open" };
}

/** People of the plan not yet linked to any account. */
export function unlinkedPeople(room: TripRoom): TripRoom["trip"]["members"] {
  const linked = new Set(room.links.map((link) => link.person_id));
  return room.trip.members.filter((person) => !linked.has(person.id));
}

/**
 * Unlinked people whose name matches one of the account's names, strongest
 * first. Weak (name-fragment) matches are offered only when nothing better is.
 */
export function selfSuggestions(
  room: TripRoom,
  names: readonly string[],
): SelfSuggestion[] {
  const known = names.map((name) => name.trim()).filter(Boolean);
  if (!known.length) return [];
  const found = unlinkedPeople(room).flatMap((person) => {
    const match = matchPeople({ names: known }, { names: [person.name] });
    return match ? [{ ...match, personId: person.id, name: person.name }] : [];
  });
  found.sort((a, b) => compareLevels(a.level, b.level));
  const strong = found.filter((item) => item.level !== "low");
  return strong.length ? strong : found;
}

/** How well a claimant's room name fits the person they claimed. */
export function claimMatch(
  room: TripRoom,
  claim: { user_id: string; person_id: string },
): MatchResult | null {
  const displayName = room.members.find(
    (member) => member.user_id === claim.user_id,
  )?.display_name;
  if (!displayName) return null;
  return matchPeople(
    { names: [displayName] },
    { names: [personName(room, claim.person_id)] },
  );
}
