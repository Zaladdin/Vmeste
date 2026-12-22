/**
 * How a friend's copy of a shared plan travels between the friend's devices.
 * Each device may bring the organizer's changes in by itself, so two versions
 * often meet although the person edited only one of them.
 */
import { canonicalJson } from "./canonical";
import type { Trip } from "./model";
import { mergePlan } from "./plan-merge";

type Expenses = NonNullable<Trip["expenses"]>;
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** The cloud form: events of the followed plan that the copy has unchanged
 * are sent as ids, so the copy does not double in size. */
export function packCopy(trip: Trip): object {
  const { revision: _local, followed, ...plan } = trip;
  if (!followed) return plan;
  const own = new Map(trip.events.map((event) => [event.id, event]));
  return {
    ...plan,
    followed: {
      ...followed,
      plan: {
        ...followed.plan,
        events: followed.plan.events.map((event) =>
          same(own.get(event.id), event) ? event.id : event,
        ),
      },
    },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Undo `packCopy`; anything malformed is left for the schema to reject. */
export function unpackCopy(data: unknown): unknown {
  if (!isRecord(data) || !isRecord(data.followed)) return data;
  const { followed, events } = data;
  const { plan } = followed;
  if (!isRecord(plan) || !Array.isArray(plan.events) || !Array.isArray(events))
    return data;
  const own = new Map(
    events.filter(isRecord).map((event) => [event.id, event]),
  );
  return {
    ...data,
    followed: {
      ...followed,
      plan: {
        ...plan,
        events: plan.events.map((event: unknown) =>
          typeof event === "string" ? own.get(event) : event,
        ),
      },
    },
  };
}

/** The room's version number alone does not make two copies different. */
export function sameCopy(a: Trip, b: Trip): boolean {
  const comparable = ({ revision: _local, followed, ...plan }: Trip) => ({
    ...plan,
    followed: followed && { roomId: followed.roomId, plan: followed.plan },
  });
  return same(comparable(a), comparable(b));
}

/** Null when both sides changed the same expense differently. */
function mergeExpenses(
  base: Expenses,
  mine: Expenses,
  theirs: Expenses,
): Expenses | null {
  const byId = (items: Expenses) => new Map(items.map((e) => [e.id, e]));
  const [old, own, other] = [byId(base), byId(mine), byId(theirs)];
  const merged: Expenses = [];
  for (const id of new Set([...own.keys(), ...other.keys()])) {
    const [was, here, there] = [old.get(id), own.get(id), other.get(id)];
    if (!same(here, was) && !same(there, was) && !same(here, there))
      return null;
    const kept = same(here, was) ? there : here;
    if (kept) merged.push(kept);
  }
  return merged;
}

/** Order does not matter when two merge results are compared. */
function unordered(trip: Trip): object {
  const sorted = <T extends { id: string }>(items: T[]) =>
    [...items].sort((a, b) => a.id.localeCompare(b.id));
  const { followed: _followed, revision: _revision, ...plan } = trip;
  return {
    ...plan,
    members: sorted(plan.members),
    events: sorted(plan.events).map((event) => ({
      ...event,
      memberIds: [...event.memberIds].sort(),
    })),
  };
}

/** One side removed an event or a person that the other side changed. */
function removedAndChanged(base: Trip, side: Trip, other: Trip): boolean {
  const lost = <T extends { id: string }>(was: T[], here: T[], there: T[]) =>
    was.some((item) => {
      const changed = there.find(({ id }) => id === item.id);
      return (
        changed &&
        !same(changed, item) &&
        !here.some(({ id }) => id === item.id)
      );
    });
  return (
    lost(base.events, side.events, other.events) ||
    lost(base.members, side.members, other.members)
  );
}

/**
 * Join two versions of a copy that grew from `base`, the version both devices
 * had. Null when they contradict each other: then both must be kept.
 */
export function mergeCopies(
  base: Trip | undefined,
  mine: Trip,
  theirs: Trip,
): Trip | null {
  if (!base?.followed || !mine.followed || !theirs.followed) return null;
  const followed =
    mine.followed.revision > theirs.followed.revision
      ? mine.followed
      : theirs.followed;
  if ([base, mine, theirs].some((t) => t.followed?.roomId !== followed.roomId))
    return null;
  /** With the same organizer's plan everywhere only own edits differ. */
  const current = (trip: Trip): Trip =>
    trip.followed && trip.followed.revision < followed.revision
      ? { ...mergePlan(trip.followed.plan, trip, followed.plan), followed }
      : trip;
  try {
    const [was, here, there] = [base, mine, theirs].map(current);
    if (removedAndChanged(was, here, there)) return null;
    if (removedAndChanged(was, there, here)) return null;
    const expenses = mergeExpenses(
      was.expenses ?? [],
      here.expenses ?? [],
      there.expenses ?? [],
    );
    if (!expenses) return null;
    const costs = { expenses: expenses.length ? expenses : undefined };
    const merged = mergePlan(was, { ...here, ...costs }, there);
    // Whichever side is asked first wins a contradiction: no difference
    // between the two answers means that there was none.
    const reversed = mergePlan(was, { ...there, ...costs }, here);
    if (!same(unordered(merged), unordered(reversed))) return null;
    return { ...merged, revision: mine.revision, followed };
  } catch {
    return null;
  }
}
