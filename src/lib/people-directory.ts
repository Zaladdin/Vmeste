/**
 * One profile per real person across all trips of this account.
 *
 * Trip members stay `{id, name}` inside each trip (the format synced devices
 * and shared rooms validate). The directory only points at `(tripId,
 * memberId)` pairs, so it never changes trips. Every function is pure and
 * returns a new directory; nothing merges without an explicit call.
 */
import { z } from "zod";
import type { Trip } from "./model";
import {
  compareLevels,
  matchPeople,
  type MatchLevel,
  type MatchResult,
} from "./person-match";

const MAX_PEOPLE = 2000;
const MAX_HISTORY = 50;
const id = z.string().min(1).max(100);
const linkSchema = z.object({ tripId: id, memberId: id }).strict();
const shortList = (max: number) =>
  z.array(z.string().trim().min(1).max(120)).max(max);

export const profileSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(120),
    aliases: shortList(30),
    emails: z.array(z.string().trim().email().max(200)).max(10),
    phones: z
      .array(
        z
          .string()
          .trim()
          .regex(/^\+?[\d\s()-]{5,30}$/u, "Телефон: цифры, пробелы, скобки, +"),
      )
      .max(10),
    notes: z.string().max(4000),
    links: z.array(linkSchema).max(500),
    /** IDs of profiles merged into this one; kept for traceability. */
    mergedIds: z.array(id).max(500),
    createdAt: z.number().int().min(0),
    updatedAt: z.number().int().min(0),
  })
  .strict();
export type PersonProfile = z.infer<typeof profileSchema>;
export type MemberLink = z.infer<typeof linkSchema>;

const mergeRecordSchema = z
  .object({
    id,
    at: z.number().int().min(0),
    keepId: id,
    mergedIds: z.array(id).min(1).max(100),
    /** Every involved profile exactly as it was before the merge. */
    before: z.array(profileSchema).min(2).max(101),
  })
  .strict();
export type MergeRecord = z.infer<typeof mergeRecordSchema>;

const directorySchema = z
  .object({
    version: z.literal(1),
    revision: z.number().int().min(0),
    people: z.array(profileSchema).max(MAX_PEOPLE),
    /** Sorted pairs confirmed as different people. */
    separate: z.array(z.tuple([id, id])).max(5000),
    /** Sorted pairs put aside with "review later". */
    deferred: z.array(z.tuple([id, id])).max(5000),
    history: z.array(mergeRecordSchema).max(MAX_HISTORY),
  })
  .strict();
export type PeopleDirectory = z.infer<typeof directorySchema>;

export const EMPTY_DIRECTORY: PeopleDirectory = {
  version: 1,
  revision: 0,
  people: [],
  separate: [],
  deferred: [],
  history: [],
};

export function parseDirectory(value: unknown): PeopleDirectory {
  if (value === undefined || value === null) return EMPTY_DIRECTORY;
  const result = directorySchema.safeParse(value);
  if (!result.success)
    throw new Error(
      "Справочник участников повреждён. Восстановите резервную копию.",
    );
  return result.data;
}

/** Names written on documents, per trip member (from confirmed document people). */
export type DocumentNames = readonly {
  tripId: string;
  memberId: string;
  name: string;
}[];

const linkKey = (link: MemberLink) => `${link.tripId}\u0000${link.memberId}`;
export const pairKey = (a: string, b: string): [string, string] =>
  a < b ? [a, b] : [b, a];
const hasPair = (pairs: readonly [string, string][], a: string, b: string) => {
  const [x, y] = pairKey(a, b);
  return pairs.some(([p, q]) => p === x && q === y);
};

function hasOwnData(profile: PersonProfile): boolean {
  return (
    profile.aliases.length > 0 ||
    profile.emails.length > 0 ||
    profile.phones.length > 0 ||
    profile.notes.trim() !== "" ||
    profile.mergedIds.length > 0
  );
}

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The same ID on every device for a member's automatically created profile,
 * so two devices never create two different people for one trip member.
 */
export function autoProfileId(link: MemberLink): string {
  const key = linkKey(link);
  return `auto-${fnv1a(key, 0x811c9dc5)}${fnv1a(key, 0x01000193)}`;
}

function prunePairs(
  pairs: readonly [string, string][],
  alive: ReadonlySet<string>,
): [string, string][] {
  return pairs.filter(([a, b]) => alive.has(a) && alive.has(b));
}

/**
 * Bring the directory in line with the trips: drop links to members that no
 * longer exist and give every unlinked member a new profile of their own.
 * New members are never attached to existing people automatically.
 */
export function reconcileDirectory(
  directory: PeopleDirectory,
  trips: readonly Trip[],
  now: number,
  newId: (link: MemberLink) => string = autoProfileId,
): { directory: PeopleDirectory; changed: boolean } {
  const taken = new Set(
    directory.people.flatMap((person) => [person.id, ...person.mergedIds]),
  );
  const freshId = (link: MemberLink) => {
    const candidate = newId(link);
    const id = taken.has(candidate) ? crypto.randomUUID() : candidate;
    taken.add(id);
    return id;
  };
  const existing = new Set(
    trips.flatMap((trip) =>
      trip.members.map((member) =>
        linkKey({ tripId: trip.id, memberId: member.id }),
      ),
    ),
  );
  const claimed = new Set<string>();
  let changed = false;
  const people: PersonProfile[] = [];
  for (const profile of directory.people) {
    const links = profile.links.filter((link) => {
      const key = linkKey(link);
      if (!existing.has(key) || claimed.has(key)) return false;
      claimed.add(key);
      return true;
    });
    if (links.length !== profile.links.length) changed = true;
    if (!links.length && !hasOwnData(profile)) {
      changed = true;
      continue;
    }
    people.push(
      links.length === profile.links.length
        ? profile
        : { ...profile, links, updatedAt: now },
    );
  }
  for (const trip of trips)
    for (const member of trip.members) {
      const link = { tripId: trip.id, memberId: member.id };
      if (claimed.has(linkKey(link))) continue;
      changed = true;
      people.push({
        id: freshId(link),
        name: member.name,
        aliases: [],
        emails: [],
        phones: [],
        notes: "",
        links: [link],
        mergedIds: [],
        createdAt: now,
        updatedAt: now,
      });
    }
  if (people.length > MAX_PEOPLE)
    throw new Error("В справочнике может быть не больше 2000 человек.");
  if (!changed) return { directory, changed };
  const alive = new Set(people.map((person) => person.id));
  return {
    directory: {
      ...directory,
      people,
      separate: prunePairs(directory.separate, alive),
      deferred: prunePairs(directory.deferred, alive),
    },
    changed,
  };
}

/** Every name this person is known by: profile, aliases, trip members, documents. */
export function profileNames(
  profile: PersonProfile,
  trips: readonly Trip[],
  documentNames: DocumentNames = [],
): string[] {
  const keys = new Set(profile.links.map(linkKey));
  const names = [profile.name, ...profile.aliases];
  for (const trip of trips)
    for (const member of trip.members)
      if (keys.has(linkKey({ tripId: trip.id, memberId: member.id })))
        names.push(member.name);
  for (const entry of documentNames)
    if (keys.has(linkKey(entry))) names.push(entry.name);
  return [...new Set(names.map((name) => name.trim()).filter(Boolean))];
}

export interface DuplicateCandidate extends MatchResult {
  ids: [string, string];
  deferred: boolean;
}

/** Possible duplicates, strongest first; pairs marked "different" are skipped. */
export function findDuplicates(
  directory: PeopleDirectory,
  trips: readonly Trip[],
  documentNames: DocumentNames = [],
): DuplicateCandidate[] {
  const evidence = directory.people.map((profile) => ({
    profile,
    names: profileNames(profile, trips, documentNames),
  }));
  const result: DuplicateCandidate[] = [];
  for (let i = 0; i < evidence.length; i++)
    for (let j = i + 1; j < evidence.length; j++) {
      const a = evidence[i];
      const b = evidence[j];
      if (hasPair(directory.separate, a.profile.id, b.profile.id)) continue;
      const match = matchPeople(
        { names: a.names, emails: a.profile.emails, phones: a.profile.phones },
        { names: b.names, emails: b.profile.emails, phones: b.profile.phones },
      );
      if (!match) continue;
      result.push({
        ...match,
        ids: pairKey(a.profile.id, b.profile.id),
        deferred: hasPair(directory.deferred, a.profile.id, b.profile.id),
      });
    }
  return result.sort(
    (x, y) =>
      Number(x.deferred) - Number(y.deferred) ||
      compareLevels(x.level, y.level),
  );
}

function findProfile(directory: PeopleDirectory, profileId: string) {
  const profile = directory.people.find((person) => person.id === profileId);
  if (!profile)
    throw new Error("Участник не найден. Обновите список и попробуйте снова.");
  return profile;
}

const unique = <T>(values: T[], key: (value: T) => string = String): T[] => {
  const seen = new Set<string>();
  return values.filter((value) => {
    const k = key(value);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/**
 * Merge profiles into `keepId`. Links, names, contacts and notes move to the
 * survivor; the merged IDs stay traceable and a snapshot allows undo.
 */
export function mergeProfiles(
  directory: PeopleDirectory,
  keepId: string,
  mergeIds: readonly string[],
  now: number,
  recordId: string = crypto.randomUUID(),
): PeopleDirectory {
  if (
    !mergeIds.length ||
    mergeIds.length > 100 ||
    new Set(mergeIds).size !== mergeIds.length ||
    mergeIds.includes(keepId)
  )
    throw new Error("Выберите разных участников для объединения.");
  const survivor = findProfile(directory, keepId);
  const merged = mergeIds.map((profileId) => findProfile(directory, profileId));
  const all = [survivor, ...merged];
  const removed = new Set(mergeIds);
  const result: PersonProfile = {
    ...survivor,
    aliases: unique(
      [...survivor.aliases, ...merged.flatMap((p) => [p.name, ...p.aliases])],
      (name) => name.toLocaleLowerCase("ru"),
    )
      .filter(
        (name) =>
          name.toLocaleLowerCase("ru") !==
          survivor.name.toLocaleLowerCase("ru"),
      )
      .slice(0, 30),
    emails: unique(
      all.flatMap((p) => p.emails),
      (e) => e.toLowerCase(),
    ).slice(0, 10),
    phones: unique(all.flatMap((p) => p.phones)).slice(0, 10),
    notes: all
      .map((p) => p.notes.trim())
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 4000),
    links: unique(
      all.flatMap((p) => p.links),
      linkKey,
    ),
    mergedIds: unique([
      ...survivor.mergedIds,
      ...merged.flatMap((p) => [p.id, ...p.mergedIds]),
    ]),
    updatedAt: now,
  };
  const remap = (pairs: readonly [string, string][]) =>
    unique(
      pairs
        .map(([a, b]) =>
          pairKey(removed.has(a) ? keepId : a, removed.has(b) ? keepId : b),
        )
        .filter(([a, b]) => a !== b),
      ([a, b]) => `${a}\u0000${b}`,
    );
  return {
    ...directory,
    people: directory.people
      .filter((person) => !removed.has(person.id))
      .map((person) => (person.id === keepId ? result : person)),
    separate: remap(directory.separate),
    deferred: remap(directory.deferred),
    history: [
      ...directory.history,
      { id: recordId, at: now, keepId, mergedIds: [...mergeIds], before: all },
    ].slice(-MAX_HISTORY),
  };
}

/**
 * Merge every given pair (already confirmed by the person as one group
 * action). Connected pairs form one group; the profile with the most trip
 * records, then the oldest, is kept.
 */
export function mergePairs(
  directory: PeopleDirectory,
  pairs: readonly [string, string][],
  now: number,
  newId: () => string = () => crypto.randomUUID(),
): PeopleDirectory {
  const parent = new Map<string, string>();
  const root = (value: string): string => {
    const up = parent.get(value) ?? value;
    if (up === value) return value;
    const top = root(up);
    parent.set(value, top);
    return top;
  };
  for (const [a, b] of pairs) parent.set(root(a), root(b));
  const groups = new Map<string, PersonProfile[]>();
  for (const profile of directory.people) {
    if (!parent.has(profile.id) && ![...parent.values()].includes(profile.id))
      continue;
    const key = root(profile.id);
    groups.set(key, [...(groups.get(key) ?? []), profile]);
  }
  let result = directory;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [keep, ...rest] = [...group].sort(
      (a, b) => b.links.length - a.links.length || a.createdAt - b.createdAt,
    );
    result = mergeProfiles(
      result,
      keep.id,
      rest.map((profile) => profile.id),
      now,
      newId(),
    );
  }
  return result;
}

/** Whether a merge can still be undone: no later merge touched these people. */
export function canUndoMerge(
  directory: PeopleDirectory,
  recordId: string,
): boolean {
  const index = directory.history.findIndex((record) => record.id === recordId);
  if (index < 0) return false;
  const record = directory.history[index];
  const survivor = directory.people.find((p) => p.id === record.keepId);
  if (
    !survivor ||
    record.mergedIds.some(
      (profileId) =>
        !survivor.mergedIds.includes(profileId) ||
        directory.people.some((person) => person.id === profileId),
    )
  )
    return false;
  const involved = new Set([record.keepId, ...record.mergedIds]);
  return directory.history
    .slice(index + 1)
    .every(
      (later) =>
        !involved.has(later.keepId) &&
        !later.mergedIds.some((profileId) => involved.has(profileId)),
    );
}

/**
 * Restore the profiles of one merge. Links the survivor gained after the
 * merge stay with it; edits made to the survivor since then are kept on it.
 */
export function undoMerge(
  directory: PeopleDirectory,
  recordId: string,
  now: number,
): PeopleDirectory {
  if (!canUndoMerge(directory, recordId))
    throw new Error(
      "Это объединение уже нельзя отменить: участники изменились позже.",
    );
  const record = directory.history.find((item) => item.id === recordId)!;
  const current = findProfile(directory, record.keepId);
  const restoredLinks = new Set(
    record.before
      .filter((profile) => profile.id !== record.keepId)
      .flatMap((profile) => profile.links.map(linkKey)),
  );
  const currentLinks = new Set(current.links.map(linkKey));
  const beforeKeep = record.before.find((p) => p.id === record.keepId)!;
  const restoredSurvivor: PersonProfile = {
    ...current,
    aliases: beforeKeep.aliases,
    emails: beforeKeep.emails,
    phones: beforeKeep.phones,
    notes: beforeKeep.notes,
    mergedIds: beforeKeep.mergedIds,
    links: current.links.filter((link) => !restoredLinks.has(linkKey(link))),
    updatedAt: now,
  };
  const restoredOthers = record.before
    .filter((profile) => profile.id !== record.keepId)
    .map((profile) => ({
      ...profile,
      // A member that left its trip since the merge is not brought back.
      links: profile.links.filter((link) => currentLinks.has(linkKey(link))),
      updatedAt: now,
    }));
  return {
    ...directory,
    people: [
      ...directory.people.map((person) =>
        person.id === record.keepId ? restoredSurvivor : person,
      ),
      ...restoredOthers,
    ],
    history: directory.history.filter((item) => item.id !== recordId),
  };
}

export function markDifferent(
  directory: PeopleDirectory,
  a: string,
  b: string,
): PeopleDirectory {
  findProfile(directory, a);
  findProfile(directory, b);
  if (a === b) throw new Error("Выберите двух разных участников.");
  const pair = pairKey(a, b);
  return {
    ...directory,
    separate: hasPair(directory.separate, a, b)
      ? directory.separate
      : [...directory.separate, pair],
    deferred: directory.deferred.filter(
      ([x, y]) => !(x === pair[0] && y === pair[1]),
    ),
  };
}

export function deferPair(
  directory: PeopleDirectory,
  a: string,
  b: string,
): PeopleDirectory {
  findProfile(directory, a);
  findProfile(directory, b);
  return hasPair(directory.deferred, a, b)
    ? directory
    : { ...directory, deferred: [...directory.deferred, pairKey(a, b)] };
}

export const profileEditSchema = profileSchema.pick({
  name: true,
  aliases: true,
  emails: true,
  phones: true,
  notes: true,
});
export type ProfileEdit = z.infer<typeof profileEditSchema>;

export function updateProfile(
  directory: PeopleDirectory,
  profileId: string,
  edit: ProfileEdit,
  now: number,
): PeopleDirectory {
  const parsed = profileEditSchema.safeParse(edit);
  if (!parsed.success)
    throw new Error(
      parsed.error.issues[0]?.message ?? "Проверьте данные участника.",
    );
  const profile = findProfile(directory, profileId);
  const updated = { ...profile, ...parsed.data, updatedAt: now };
  return {
    ...directory,
    people: directory.people.map((person) =>
      person.id === profileId ? updated : person,
    ),
  };
}

/** Move one trip member out of a profile into a profile of its own. */
export function separateMember(
  directory: PeopleDirectory,
  profileId: string,
  link: MemberLink,
  memberName: string,
  now: number,
  newId: string = crypto.randomUUID(),
): PeopleDirectory {
  const profile = findProfile(directory, profileId);
  const key = linkKey(link);
  if (!profile.links.some((item) => linkKey(item) === key))
    throw new Error("Эта запись уже не связана с участником.");
  if (profile.links.length === 1)
    throw new Error("У участника осталась только эта запись.");
  const fresh: PersonProfile = {
    id: newId,
    name: memberName,
    aliases: [],
    emails: [],
    phones: [],
    notes: "",
    links: [link],
    mergedIds: [],
    createdAt: now,
    updatedAt: now,
  };
  return markDifferent(
    {
      ...directory,
      people: [
        ...directory.people.map((person) =>
          person.id === profileId
            ? {
                ...person,
                links: person.links.filter((item) => linkKey(item) !== key),
                updatedAt: now,
              }
            : person,
        ),
        fresh,
      ],
    },
    profileId,
    newId,
  );
}

/** Trips where one person is written down more than once. */
export function repeatedInTrips(
  profile: PersonProfile,
  trips: readonly Trip[],
): Trip[] {
  const counts = new Map<string, number>();
  for (const link of profile.links)
    counts.set(link.tripId, (counts.get(link.tripId) ?? 0) + 1);
  return trips.filter((trip) => (counts.get(trip.id) ?? 0) > 1);
}

export function profileTrips(
  profile: PersonProfile,
  trips: readonly Trip[],
): Trip[] {
  const ids = new Set(profile.links.map((link) => link.tripId));
  return trips.filter((trip) => ids.has(trip.id));
}

export type { MatchLevel };
