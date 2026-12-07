/**
 * Combining two copies of the people directory (this device and the cloud)
 * and carrying a trip's profiles through a backup file.
 */
import { z } from "zod";
import {
  profileEditSchema,
  type MergeRecord,
  type PeopleDirectory,
  type PersonProfile,
} from "./people-directory";

function newer(a: PersonProfile, b: PersonProfile): PersonProfile {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  // Same moment on two devices: pick the same copy on both of them.
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function pairUnion(
  a: readonly [string, string][],
  b: readonly [string, string][],
): [string, string][] {
  const seen = new Map<string, [string, string]>();
  for (const pair of [...a, ...b]) seen.set(pair.join("\u0000"), pair);
  return [...seen.values()];
}

/**
 * Merge two copies of the directory. For a profile edited on both devices
 * the later edit wins as a whole. A profile merged away on one device (its
 * ID is in the survivor's `mergedIds`) is not brought back by the other copy.
 * Links are settled afterwards by `reconcileDirectory` against the trips;
 * the most recently edited profile claims a disputed trip record first.
 */
export function mergeDirectories(
  local: PeopleDirectory,
  remote: PeopleDirectory,
): PeopleDirectory {
  const winners = new Map<string, PersonProfile>();
  for (const profile of [...local.people, ...remote.people]) {
    const other = winners.get(profile.id);
    winners.set(profile.id, other ? newer(other, profile) : profile);
  }
  // Newest edit first. A profile is merged away only by a profile that stays
  // and was edited later; so opposite merges on two devices keep one side,
  // and a merged profile edited afterwards elsewhere stays for review.
  const ranked = [...winners.values()].sort(
    (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
  );
  const absorbed = new Set<string>();
  const people: PersonProfile[] = [];
  for (const profile of ranked) {
    if (absorbed.has(profile.id)) continue;
    people.push(profile);
    for (const id of profile.mergedIds) absorbed.add(id);
  }
  const byId = new Map(people.map((profile) => [profile.id, profile]));

  const records = new Map<string, MergeRecord>();
  for (const record of [...local.history, ...remote.history])
    records.set(record.id, record);
  // A merge undone on either device no longer shows in its survivor.
  const history = [...records.values()]
    .filter((record) => {
      const survivor = byId.get(record.keepId);
      return (
        survivor !== undefined &&
        record.mergedIds.every((id) => survivor.mergedIds.includes(id))
      );
    })
    .sort((a, b) => a.at - b.at)
    .slice(-50);

  const separate = pairUnion(local.separate, remote.separate);
  const separateKeys = new Set(separate.map((pair) => pair.join("\u0000")));
  return {
    version: 1,
    revision: local.revision,
    people,
    separate,
    deferred: pairUnion(local.deferred, remote.deferred).filter(
      (pair) => !separateKeys.has(pair.join("\u0000")),
    ),
    history,
  };
}

/** The same content, ignoring order and the local save counter. */
export function sameDirectory(a: PeopleDirectory, b: PeopleDirectory): boolean {
  const canonical = (directory: PeopleDirectory) =>
    JSON.stringify({
      people: [...directory.people].sort((x, y) => x.id.localeCompare(y.id)),
      separate: [...directory.separate].map((p) => p.join(":")).sort(),
      deferred: [...directory.deferred].map((p) => p.join(":")).sort(),
      history: [...directory.history].map((r) => r.id).sort(),
    });
  return canonical(a) === canonical(b);
}

export const backupPersonSchema = profileEditSchema
  .extend({ memberId: z.string().min(1).max(100) })
  .strict();
export type BackupPerson = z.infer<typeof backupPersonSchema>;

/** What a trip backup keeps about its people: names, contacts and notes. */
export function tripPeopleForBackup(
  directory: PeopleDirectory,
  tripId: string,
): BackupPerson[] {
  return directory.people.flatMap((profile) =>
    profile.links
      .filter((link) => link.tripId === tripId)
      .map((link) => ({
        memberId: link.memberId,
        name: profile.name,
        aliases: profile.aliases,
        emails: profile.emails,
        phones: profile.phones,
        notes: profile.notes,
      })),
  );
}

function hasProfileData(profile: PersonProfile): boolean {
  return (
    profile.aliases.length > 0 ||
    profile.emails.length > 0 ||
    profile.phones.length > 0 ||
    profile.notes.trim() !== ""
  );
}

/**
 * Give restored trip members their saved names, contacts and notes. Only
 * profiles of this trip that hold nothing yet are filled; nobody is merged
 * with existing people (duplicates appear in the review list instead).
 */
export function applyBackupPeople(
  directory: PeopleDirectory,
  tripId: string,
  entries: readonly BackupPerson[],
  now: number,
): PeopleDirectory {
  const byMember = new Map(entries.map((entry) => [entry.memberId, entry]));
  let changed = false;
  const people = directory.people.map((profile) => {
    if (profile.links.length !== 1 || profile.links[0].tripId !== tripId)
      return profile;
    const entry = byMember.get(profile.links[0].memberId);
    if (!entry || hasProfileData(profile)) return profile;
    const { memberId: _memberId, ...edit } = entry;
    const parsed = profileEditSchema.safeParse(edit);
    if (!parsed.success) return profile;
    changed = true;
    return { ...profile, ...parsed.data, updatedAt: now };
  });
  return changed ? { ...directory, people } : directory;
}
