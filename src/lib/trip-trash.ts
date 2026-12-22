import type { IDBPDatabase, IDBPTransaction } from "idb";
import { parseTrip, type StoredDocument, type Trip } from "./model";
import { parseDirectory } from "./people-directory";
import {
  PEOPLE_DIRECTORY_KEY,
  ROOM_COPIES_KEY,
  SELF_CHOICES_KEY,
  type VmesteDatabase,
} from "./storage-schema";

/** Deleted trips stay on this device this long. */
export const TRASH_DAYS = 30;
const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000;
/**
 * Kept in "settings", one entry per deletion: a new object store would need a
 * database upgrade, which another open tab of the app can block.
 */
const PREFIX = "trash:";
const trashKeys = () => IDBKeyRange.bound(PREFIX, `${PREFIX}\uffff`);

type Stores = ("trips" | "documents" | "settings")[];
type WriteTransaction = IDBPTransaction<VmesteDatabase, Stores, "readwrite">;

interface TrashedTrip {
  trip: Trip;
  documents: StoredDocument[];
  /** Profiles the members belonged to, to link them again. */
  people: { memberId: string; personId: string }[];
  deletedAt: number;
}

export interface TrashEntry {
  key: string;
  title: string;
  startDate: string;
  endDate: string;
  documents: number;
  deletedAt: number;
}

function asTrashed(value: unknown): TrashedTrip | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Partial<TrashedTrip>;
  return entry.trip &&
    Array.isArray(entry.documents) &&
    Array.isArray(entry.people) &&
    typeof entry.deletedAt === "number"
    ? (entry as TrashedTrip)
    : null;
}

const expired = (entry: TrashedTrip, now: number) =>
  now - entry.deletedAt > TRASH_MS;

/** Move a trip and its files to the trash inside the caller's transaction. */
export async function moveTripToTrash(
  tx: WriteTransaction,
  tripId: string,
): Promise<void> {
  const trips = tx.objectStore("trips");
  const files = tx.objectStore("documents");
  const settings = tx.objectStore("settings");
  const trip = await trips.get(tripId);
  const documents = await files.index("by-trip").getAll(tripId);
  if (trip) {
    const directory = parseDirectory(await settings.get(PEOPLE_DIRECTORY_KEY));
    const entry: TrashedTrip = {
      trip,
      documents,
      people: directory.people.flatMap((person) =>
        person.links
          .filter((link) => link.tripId === tripId)
          .map((link) => ({ memberId: link.memberId, personId: person.id })),
      ),
      deletedAt: Date.now(),
    };
    await settings.put(
      entry as unknown as Record<string, unknown>,
      `${PREFIX}${crypto.randomUUID()}`,
    );
  }
  await Promise.all([
    trips.delete(tripId),
    ...documents.map((document) => files.delete(document.id)),
  ]);
}

/** A queued job belongs to the deleted trip: its result can no longer arrive. */
function withoutPendingJob(document: StoredDocument): StoredDocument {
  const { recognition } = document;
  if (!recognition || !["queued", "processing"].includes(recognition.status))
    return document;
  const { cloudJobId: _job, cloudUserId: _user, ...rest } = recognition;
  return {
    ...document,
    recognition: {
      ...rest,
      status: "failed",
      message:
        "Распознавание остановлено: поездку удаляли. Можно распознать снова.",
    },
  };
}

/** Repoint what this device remembered about the trip to its new id. */
async function relinkSettings(
  tx: WriteTransaction,
  entry: TrashedTrip,
  tripId: string,
): Promise<void> {
  const settings = tx.objectStore("settings");
  const oldId = entry.trip.id;
  const choices = await settings.get(SELF_CHOICES_KEY);
  if (typeof choices === "object" && choices[oldId])
    await settings.put(
      { ...choices, [tripId]: choices[oldId] },
      SELF_CHOICES_KEY,
    );
  const copies = await settings.get(ROOM_COPIES_KEY);
  if (typeof copies === "object")
    await settings.put(
      Object.fromEntries(
        Object.entries(copies).map(([room, copy]) => [
          room,
          copy === oldId ? tripId : copy,
        ]),
      ),
      ROOM_COPIES_KEY,
    );
  const directory = parseDirectory(await settings.get(PEOPLE_DIRECTORY_KEY));
  let linked = false;
  const people = directory.people.map((person) => {
    const members = entry.people.filter(
      ({ personId }) =>
        personId === person.id || person.mergedIds.includes(personId),
    );
    if (!members.length) return person;
    linked = true;
    return {
      ...person,
      links: [
        ...person.links,
        ...members.map(({ memberId }) => ({ tripId, memberId })),
      ],
      updatedAt: Date.now(),
    };
  });
  if (linked)
    await settings.put(
      {
        ...directory,
        people,
        revision: directory.revision + 1,
      } as unknown as Record<string, unknown>,
      PEOPLE_DIRECTORY_KEY,
    );
}

/** The "recently deleted" list of one account's database. */
export function createTripTrash(
  database: () => Promise<IDBPDatabase<VmesteDatabase>>,
) {
  /** Newest first, without entries past their term. */
  async function listTrash(): Promise<TrashEntry[]> {
    const db = await database();
    const store = db.transaction("settings").store;
    const [keys, values] = await Promise.all([
      store.getAllKeys(trashKeys()),
      store.getAll(trashKeys()),
    ]);
    const now = Date.now();
    return keys
      .flatMap((key, index) => {
        const entry = asTrashed(values[index]);
        if (!entry || expired(entry, now)) return [];
        const { title, startDate, endDate } = entry.trip;
        return [
          {
            key,
            title,
            startDate,
            endDate,
            documents: entry.documents.length,
            deletedAt: entry.deletedAt,
          },
        ];
      })
      .sort((a, b) => b.deletedAt - a.deletedAt);
  }

  /**
   * Put a deleted trip back with its files. It gets a new id: the old one is
   * already marked as deleted for the account's other devices.
   */
  async function restoreFromTrash(key: string): Promise<Trip> {
    const db = await database();
    const stores: Stores = ["trips", "documents", "settings"];
    const tx = db.transaction(stores, "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const entry = key.startsWith(PREFIX)
        ? asTrashed(await tx.objectStore("settings").get(key))
        : null;
      if (!entry || expired(entry, Date.now()))
        throw new Error("Удалённая поездка не найдена.");
      const trip = parseTrip({ ...entry.trip, id: crypto.randomUUID() });
      await tx.objectStore("trips").add(trip);
      for (const document of entry.documents)
        await tx
          .objectStore("documents")
          .add({ ...withoutPendingJob(document), tripId: trip.id });
      await relinkSettings(tx, entry, trip.id);
      await tx.objectStore("settings").delete(key);
      await tx.done;
      return trip;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Already aborted. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }

  async function deleteFromTrash(key: string): Promise<void> {
    if (!key.startsWith(PREFIX)) return;
    const db = await database();
    await db.delete("settings", key);
  }

  /** Free the space of trips deleted more than TRASH_DAYS ago. */
  async function purgeExpiredTrash(): Promise<void> {
    const db = await database();
    const tx = db.transaction("settings", "readwrite");
    const now = Date.now();
    for (
      let cursor = await tx.store.openCursor(trashKeys());
      cursor;
      cursor = await cursor.continue()
    ) {
      const entry = asTrashed(cursor.value);
      if (entry && expired(entry, now)) await cursor.delete();
    }
    await tx.done;
  }

  return { listTrash, restoreFromTrash, deleteFromTrash, purgeExpiredTrash };
}
