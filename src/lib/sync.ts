import { parseTrip, type Trip } from "./model";
import {
  MAX_SYNCED_TRIP_BYTES,
  SYNC_PAGE,
  SyncConflictError,
  type RemoteTrip,
  type SyncRemote,
} from "./sync-client";
import { mergeCopies, packCopy, sameCopy, unpackCopy } from "./sync-copies";

/** What this device knows about each synced trip. */
export interface SyncEntry {
  /** Server revision of the copy this device last saw or sent. */
  cloudRevision: number;
  /** Local trip revision at that moment; a different one means local edits. */
  localRevision: number;
  /** For a copy of a shared plan: the version both sides had then. */
  base?: Trip;
}
export interface SyncState {
  /** Server time of the newest change already pulled. */
  lastPulledAt?: string;
  trips: Record<string, SyncEntry>;
}
/**
 * Local writes take the revision the trip had when sync looked at it and
 * throw LocalChangedError if the person saved something in the meantime.
 */
export interface SyncLocal {
  loadTrips(): Promise<Trip[]>;
  /** Store a trip as received. `expected`: local revision, or null if absent. */
  applyRemote(trip: Trip, expected: number | null): Promise<Trip>;
  remove(tripId: string, expected: number): Promise<void>;
}
export interface SyncResult {
  state: SyncState;
  /** Local trips were added, replaced or removed. */
  changed: boolean;
  /** Titles of trips edited on two devices; the local version was kept as a copy. */
  conflicts: string[];
  /** First failure; the state still records everything done before it. */
  error?: unknown;
}

/** A local save happened while sync was working; the next round retries. */
export class LocalChangedError extends Error {
  constructor() {
    super("Поездка изменилась на этом устройстве во время синхронизации.");
    this.name = "LocalChangedError";
  }
}

export const EMPTY_SYNC_STATE: SyncState = { trips: {} };
const COPY_SUFFIX = " (копия с этого устройства)";
/** Pull a little earlier than the cursor: commits may land out of order. */
export const PULL_OVERLAP_MS = 5000;
/**
 * The server measures its own JSON text, which adds spaces after ":" and ","
 * compared with JSON.stringify; keep a margin so a trip is never rejected there.
 */
const CLIENT_MAX_BYTES = Math.floor(MAX_SYNCED_TRIP_BYTES * 0.8);

function parseBase(value: unknown): Pick<SyncEntry, "base"> {
  if (value === undefined) return {};
  try {
    return { base: parseTrip(value) };
  } catch {
    return {}; // Then a conflict keeps both versions.
  }
}
const baseOf = (trip: Trip): Pick<SyncEntry, "base"> =>
  trip.followed ? { base: trip } : {};

export function parseSyncState(value: unknown): SyncState {
  if (typeof value !== "object" || value === null) return EMPTY_SYNC_STATE;
  const raw = value as Record<string, unknown>;
  const trips: Record<string, SyncEntry> = {};
  if (typeof raw.trips === "object" && raw.trips !== null)
    for (const [id, entry] of Object.entries(raw.trips)) {
      const { cloudRevision, localRevision, base } = (entry ?? {}) as Record<
        string,
        unknown
      >;
      if (
        Number.isSafeInteger(cloudRevision) &&
        Number.isSafeInteger(localRevision)
      )
        trips[id] = {
          cloudRevision: cloudRevision as number,
          localRevision: localRevision as number,
          ...parseBase(base),
        };
    }
  return {
    trips,
    ...(typeof raw.lastPulledAt === "string"
      ? { lastPulledAt: raw.lastPulledAt }
      : {}),
  };
}

function isDirty(trip: Trip, entry?: SyncEntry): boolean {
  return !entry || (trip.revision ?? 0) !== entry.localRevision;
}

function pullFrom(cursor?: string): string | undefined {
  if (!cursor) return undefined;
  const time = Date.parse(cursor);
  return Number.isFinite(time)
    ? new Date(time - PULL_OVERLAP_MS).toISOString()
    : undefined;
}

async function pullAll(remote: SyncRemote, since?: string) {
  const rows: RemoteTrip[] = [];
  let cursor = since;
  for (;;) {
    const page = await remote.list(cursor);
    rows.push(...page);
    if (page.length < SYNC_PAGE) return rows;
    cursor = page[page.length - 1].updated_at;
  }
}

/**
 * One sync round: pull changes from other devices, then push local edits and
 * deletions. Never loses work: if a trip changed on both sides, the remote
 * version wins in place and the local version is saved as a separate copy.
 * The returned state is always safe to store, even when `error` is set.
 */
export async function syncTrips(
  local: SyncLocal,
  remote: SyncRemote,
  previous: SyncState,
): Promise<SyncResult> {
  const trips = { ...previous.trips };
  const conflicts: string[] = [];
  let changed = false;
  let error: unknown;
  let cursor = previous.lastPulledAt;
  /** Rows after this point must be pulled again (unreadable or postponed). */
  let holdCursor = false;
  const removedHere = new Set<string>();
  const done = (): SyncResult => ({
    state: { trips, ...(cursor ? { lastPulledAt: cursor } : {}) },
    changed,
    conflicts,
    ...(error === undefined ? {} : { error }),
  });
  const advance = (row: RemoteTrip) => {
    if (holdCursor) return;
    if (!cursor || Date.parse(row.updated_at) > Date.parse(cursor))
      cursor = row.updated_at;
  };

  let rows: RemoteTrip[];
  try {
    rows = await pullAll(remote, pullFrom(previous.lastPulledAt));
  } catch (failure) {
    error = failure;
    return done();
  }
  const byId = new Map((await local.loadTrips()).map((t) => [t.id, t]));
  for (const row of rows) {
    const entry = trips[row.trip_id];
    const mine = byId.get(row.trip_id);
    if (entry && entry.cloudRevision === row.revision) {
      advance(row); // Already applied, or our own write.
      continue;
    }
    try {
      if (row.deleted) {
        if (mine && !isDirty(mine, entry)) {
          await local.remove(row.trip_id, mine.revision ?? 0);
          removedHere.add(row.trip_id);
          byId.delete(row.trip_id);
          changed = true;
          delete trips[row.trip_id];
        } else if (mine) {
          // Edited here after it was deleted elsewhere: keep it and re-upload.
          trips[row.trip_id] = {
            cloudRevision: row.revision,
            localRevision: -1,
          };
        } else delete trips[row.trip_id];
        advance(row);
        continue;
      }
      let incoming: Trip;
      try {
        incoming = parseTrip(unpackCopy(row.data));
      } catch {
        // Written by a newer app version: keep pulling it until it can be read.
        holdCursor = true;
        continue;
      }
      const conflict =
        mine && isDirty(mine, entry) && !sameCopy(mine, incoming);
      // Updates of a shared plan are automatic: they must not look like the
      // person edited the trip on two devices.
      const merged = conflict ? mergeCopies(entry?.base, mine, incoming) : null;
      if (conflict && !merged) {
        const { revision: _r, followed: _followed, ...plan } = mine;
        await local.applyRemote(
          {
            ...plan,
            id: crypto.randomUUID(),
            title: `${mine.title.slice(0, 160 - COPY_SUFFIX.length)}${COPY_SUFFIX}`,
          },
          null,
        );
        conflicts.push(mine.title);
      }
      const saved = await local.applyRemote(
        merged ?? incoming,
        mine ? (mine.revision ?? 0) : null,
      );
      byId.set(saved.id, saved);
      trips[row.trip_id] = {
        cloudRevision: row.revision,
        // A merged trip still has to be sent.
        localRevision: merged ? -1 : (saved.revision ?? 0),
        ...baseOf(incoming),
      };
      changed = true;
      advance(row);
    } catch (failure) {
      // A local save raced this row, or storage failed: stop and retry later.
      if (!(failure instanceof LocalChangedError)) error = failure;
      holdCursor = true;
      return done();
    }
  }

  // Push local edits and new trips (including conflict copies made above).
  const current = await local.loadTrips();
  for (const trip of current) {
    const entry = trips[trip.id];
    if (!isDirty(trip, entry)) continue;
    const data = packCopy(trip);
    if (
      new TextEncoder().encode(JSON.stringify(data)).length > CLIENT_MAX_BYTES
    ) {
      error ??= new Error(
        `«${trip.title}» слишком большая для синхронизации. Сократите заметки.`,
      );
      continue;
    }
    try {
      const revision = await remote.push(
        trip.id,
        data,
        entry?.cloudRevision ?? 0,
      );
      trips[trip.id] = {
        cloudRevision: revision,
        localRevision: trip.revision ?? 0,
        ...baseOf(trip),
      };
    } catch (failure) {
      // A conflict means another device wrote first: the next pull resolves it.
      // A row this device knows nothing about may be older than the cursor.
      if (failure instanceof SyncConflictError && !entry) cursor = undefined;
      if (!(failure instanceof SyncConflictError)) {
        error ??= failure;
        return done();
      }
    }
  }

  // Trips deleted on this device since the last round.
  const present = new Set(current.map((t) => t.id));
  for (const [id, entry] of Object.entries(trips)) {
    if (present.has(id) || removedHere.has(id)) continue;
    try {
      await remote.remove(id, entry.cloudRevision);
      delete trips[id];
    } catch (failure) {
      if (failure instanceof SyncConflictError) {
        delete trips[id]; // Changed elsewhere: the next pull brings it back.
        continue;
      }
      error ??= failure;
      return done();
    }
  }
  return done();
}
