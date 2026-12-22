import { openDB, type IDBPDatabase } from "idb";
import { RECOGNITION_RETRY_DELAY_MS } from "./recognition-common";
import {
  documentPeople,
  documentPeopleError,
  normalizePersonName,
  matchingPersonIds,
  personNameOrderKey,
} from "./document-people";
import {
  parseTrip,
  linkedEventIds,
  validateDocument,
  type Trip,
  type StoredDocument,
} from "./model";
import { MAX_REMEMBERED_PLACES } from "./atlas-map";
import { parseSelfChoice, type SelfChoice } from "./my-events";
import { parseBackupInfo, type BackupInfo } from "./backup-reminder";
import { LocalChangedError, parseSyncState, type SyncState } from "./sync";
import {
  parseDirectory,
  reconcileDirectory,
  type DocumentNames,
  type PeopleDirectory,
} from "./people-directory";
import { parsePeopleSyncState, type PeopleSyncState } from "./people-sync";
import {
  buildImportPlan,
  recognitionResponseSchema,
  type ImportOptions,
  type RecognitionResult,
} from "./recognition";
import { parseCityDirectory, type CityDirectory } from "./cities";
import { parseBook, type ExpenseBook } from "./expense-book";
import {
  PEOPLE_DIRECTORY_KEY,
  ROOM_COPIES_KEY,
  SELF_CHOICES_KEY,
  type VmesteDatabase,
} from "./storage-schema";
import { createTripTrash, moveTripToTrash } from "./trip-trash";

/** Shared expenses of a room as known on this device. */
const EXPENSE_BOOK_KEY = "expense-book:";
/** One entry per room: a plan may take up to a megabyte. */
const SEEN_PLAN_KEY = "seen-plan:";
const REMEMBERED_PLACES_KEY = "remembered-places";
const BACKUPS_KEY = "backups";
const SYNC_STATE_KEY = "sync-state";
const PEOPLE_SYNC_KEY = "people-sync-state";
const CITY_DIRECTORY_KEY = "city-directory";

/** City joins changed in another tab since they were read. */
export class CitiesChangedError extends Error {
  constructor() {
    super("Города изменились в другой вкладке. Откройте список заново.");
    this.name = "CitiesChangedError";
  }
}

/** The people directory changed (another tab or sync) since it was read. */
export class PeopleChangedError extends Error {
  constructor() {
    super(
      "Список участников изменился в другой вкладке. Обновлён свежий список — повторите действие.",
    );
    this.name = "PeopleChangedError";
  }
}

export interface PeopleSnapshot {
  directory: PeopleDirectory;
  trips: Trip[];
  documentNames: DocumentNames;
}

/** Raised when a save is based on an outdated copy of the trip. */
export class TripConflictError extends Error {
  constructor() {
    super(
      "План изменился в другой вкладке. Загружена свежая версия — повторите изменение.",
    );
    this.name = "TripConflictError";
  }
}

/** Every stored write bumps the revision so stale copies cannot overwrite it. */
function nextRevision(updated: Trip, current: Trip | undefined): Trip {
  return { ...updated, revision: (current?.revision ?? 0) + 1 };
}

export type DocumentPeopleSelection = {
  documentId: string;
  names: { name: string; memberId?: string }[];
};

/** Every operation, including delayed work, stays bound to this verified account. */
export function createAccountStorage(userId: string) {
  if (
    typeof userId !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)
  )
    throw new Error("Для открытия поездок нужен действующий аккаунт.");
  const databaseName = `vmeste-account:${userId.toLowerCase()}`;
  let connection: Promise<IDBPDatabase<VmesteDatabase>> | undefined;

  function database() {
    if (!connection) {
      connection = openDB<VmesteDatabase>(databaseName, 2, {
        upgrade(db) {
          if (!db.objectStoreNames.contains("trips"))
            db.createObjectStore("trips", { keyPath: "id" });
          if (!db.objectStoreNames.contains("documents")) {
            const documents = db.createObjectStore("documents", {
              keyPath: "id",
            });
            documents.createIndex("by-trip", "tripId");
          }
          if (!db.objectStoreNames.contains("settings"))
            db.createObjectStore("settings");
        },
        terminated() {
          connection = undefined;
        },
      }).catch((error: unknown) => {
        connection = undefined;
        throw error;
      });
    }
    return connection;
  }

  const { purgeExpiredTrash, ...trash } = createTripTrash(database);

  async function initializeTrips(): Promise<Trip[]> {
    // Cleaning old entries must never stop the trips from opening.
    await purgeExpiredTrash().catch(() => undefined);
    const db = await database();
    const transaction = db.transaction(["trips", "settings"], "readwrite");
    void transaction.done.catch(() => undefined);
    const trips = transaction.objectStore("trips");
    const settings = transaction.objectStore("settings");
    if (!(await settings.get("initialized"))) {
      await settings.put(true, "initialized");
    }
    const result = await trips.getAll();
    await transaction.done;
    return result.sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        a.title.localeCompare(b.title, "ru"),
    );
  }

  /**
   * Store a trip received from another device as is. Document links to events
   * or people that no longer exist in it are dropped so documents stay valid.
   */
  async function applyRemoteTrip(
    trip: Trip,
    expected: number | null,
  ): Promise<Trip> {
    const parsed = parseTrip(trip);
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    try {
      const trips = transaction.objectStore("trips");
      const current = await trips.get(parsed.id);
      // A local save since sync looked at the trip wins: sync retries later.
      if (
        expected === null
          ? current !== undefined
          : (current?.revision ?? 0) !== expected || current === undefined
      )
        throw new LocalChangedError();
      const validated = nextRevision(parsed, current);
      await trips.put(validated);
      const events = new Set(validated.events.map((event) => event.id));
      const members = new Set(validated.members.map((member) => member.id));
      const documents = transaction.objectStore("documents");
      for (const document of await documents
        .index("by-trip")
        .getAll(parsed.id)) {
        const eventIds = document.eventIds?.filter((id) => events.has(id));
        const people = document.people?.filter((p) => members.has(p.memberId));
        const eventId =
          document.eventId && events.has(document.eventId)
            ? document.eventId
            : eventIds?.[0];
        if (
          eventIds?.length === document.eventIds?.length &&
          people?.length === document.people?.length &&
          eventId === document.eventId
        )
          continue;
        const { eventId: _old, ...rest } = document;
        await documents.put({
          ...rest,
          ...(eventId ? { eventId } : {}),
          ...(eventIds ? { eventIds } : {}),
          ...(people ? { people } : {}),
        });
      }
      await transaction.done;
      return validated;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* Already aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  async function getSyncState(): Promise<SyncState> {
    const db = await database();
    return parseSyncState(await db.get("settings", SYNC_STATE_KEY));
  }

  async function setSyncState(state: SyncState): Promise<void> {
    const db = await database();
    await db.put(
      "settings",
      parseSyncState(state) as unknown as Record<string, unknown>,
      SYNC_STATE_KEY,
    );
  }

  /**
   * The account's people directory, brought in line with the stored trips in
   * the same transaction, plus the names confirmed on documents.
   */
  async function loadPeopleDirectory(): Promise<PeopleSnapshot> {
    const db = await database();
    const tx = db.transaction(["trips", "documents", "settings"], "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const trips = (await tx.objectStore("trips").getAll()).map(parseTrip);
      const stored = parseDirectory(
        await tx.objectStore("settings").get(PEOPLE_DIRECTORY_KEY),
      );
      const { directory, changed } = reconcileDirectory(
        stored,
        trips,
        Date.now(),
      );
      const saved = changed
        ? { ...directory, revision: directory.revision + 1 }
        : directory;
      if (changed)
        await tx
          .objectStore("settings")
          .put(
            saved as unknown as Record<string, unknown>,
            PEOPLE_DIRECTORY_KEY,
          );
      const documentNames = (
        await tx.objectStore("documents").getAll()
      ).flatMap((document) =>
        (document.people ?? []).map((person) => ({
          tripId: document.tripId,
          memberId: person.memberId,
          name: person.name,
        })),
      );
      await tx.done;
      return { directory: saved, trips, documentNames };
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

  /**
   * Apply one explicit change (merge, undo, edit) to the directory. Rejected
   * if another tab changed it since `expectedRevision` was read.
   */
  async function changePeopleDirectory(
    expectedRevision: number,
    change: (directory: PeopleDirectory) => PeopleDirectory,
  ): Promise<PeopleDirectory> {
    const db = await database();
    const tx = db.transaction(["trips", "settings"], "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const settings = tx.objectStore("settings");
      const stored = parseDirectory(await settings.get(PEOPLE_DIRECTORY_KEY));
      if (stored.revision !== expectedRevision) throw new PeopleChangedError();
      const trips = (await tx.objectStore("trips").getAll()).map(parseTrip);
      const now = Date.now();
      const { directory } = reconcileDirectory(change(stored), trips, now);
      const saved = parseDirectory({
        ...directory,
        revision: stored.revision + 1,
      });
      await settings.put(
        saved as unknown as Record<string, unknown>,
        PEOPLE_DIRECTORY_KEY,
      );
      await tx.done;
      return saved;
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

  /** The user's city joins (spellings of one city). */
  async function loadCityDirectory(): Promise<CityDirectory> {
    const db = await database();
    return parseCityDirectory(await db.get("settings", CITY_DIRECTORY_KEY));
  }

  /** Apply one join or split; rejected if another tab changed the joins. */
  async function changeCityDirectory(
    expectedRevision: number,
    change: (directory: CityDirectory) => CityDirectory,
  ): Promise<CityDirectory> {
    const db = await database();
    const tx = db.transaction("settings", "readwrite");
    const stored = parseCityDirectory(await tx.store.get(CITY_DIRECTORY_KEY));
    if (stored.revision !== expectedRevision) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new CitiesChangedError();
    }
    const saved = parseCityDirectory({
      ...change(stored),
      revision: stored.revision + 1,
    });
    await tx.store.put(
      saved as unknown as Record<string, unknown>,
      CITY_DIRECTORY_KEY,
    );
    await tx.done;
    return saved;
  }

  /** Store a copy merged with another device's; sync retries on a local edit. */
  async function applyRemotePeople(
    merged: PeopleDirectory,
    expectedRevision: number,
  ): Promise<PeopleDirectory> {
    try {
      return await changePeopleDirectory(expectedRevision, () => merged);
    } catch (error) {
      if (error instanceof PeopleChangedError) throw new LocalChangedError();
      throw error;
    }
  }

  async function getPeopleSyncState(): Promise<PeopleSyncState> {
    const db = await database();
    return parsePeopleSyncState(await db.get("settings", PEOPLE_SYNC_KEY));
  }

  async function setPeopleSyncState(state: PeopleSyncState): Promise<void> {
    const db = await database();
    await db.put(
      "settings",
      parsePeopleSyncState(state) as unknown as Record<string, unknown>,
      PEOPLE_SYNC_KEY,
    );
  }

  /** Save an edited copy; rejects it if the stored trip changed meanwhile. */
  async function saveTrip(trip: Trip): Promise<Trip> {
    const parsed = parseTrip(trip);
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    try {
      const trips = transaction.objectStore("trips");
      const current = await trips.get(parsed.id);
      if (current && (current.revision ?? 0) !== (parsed.revision ?? 0))
        throw new TripConflictError();
      const validated = nextRevision(parsed, current);
      const memberIds = new Set(validated.members.map((member) => member.id));
      const documents = transaction.objectStore("documents");
      await trips.put(validated);
      for (const document of await documents.index("by-trip").getAll(trip.id)) {
        if (!document.people) continue;
        const people = document.people.filter((person) =>
          memberIds.has(person.memberId),
        );
        if (people.length !== document.people.length)
          await documents.put({ ...document, people });
      }
      await transaction.done;
      return validated;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* Already aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  function confirmedName(raw: string): string {
    if (typeof raw !== "string") throw new Error("Проверьте имя участника.");
    const value = raw.normalize("NFKC").replace(/\s+/gu, " ").trim();
    const line = `Участники: ${value}`;
    const parsed = documentPeople(line);
    if (documentPeopleError(line) || parsed.length !== 1 || parsed[0] !== value)
      throw new Error(
        "Проверьте имя участника: нужны имя и фамилия без номеров и контактов.",
      );
    return value;
  }

  /** Confirm people independently of scheduling or paid document recognition. */
  async function confirmDocumentPeople(
    tripId: string,
    selections: DocumentPeopleSelection[],
  ): Promise<Trip> {
    if (!Array.isArray(selections) || selections.length > 1000)
      throw new Error("Слишком много документов.");
    const db = await database();
    const tx = db.transaction(["trips", "documents"], "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const source = await tx.objectStore("trips").get(tripId);
      if (!source) throw new Error("Поездка не найдена.");
      const trip = parseTrip(source);
      const members = [...trip.members];
      const memberIds = new Set(members.map((member) => member.id));
      const documentStore = tx.objectStore("documents");
      const documents = new Map(
        (await documentStore.index("by-trip").getAll(tripId)).map((doc) => [
          doc.id,
          doc,
        ]),
      );
      const aliases = [...documents.values()]
        .flatMap((doc) => doc.people ?? [])
        .filter((person) => memberIds.has(person.memberId));
      const changed = new Set<string>();
      const events = trip.events.map((event) => ({
        ...event,
        memberIds: [...event.memberIds],
      }));
      for (const selection of selections) {
        const doc = documents.get(selection.documentId);
        if (!doc)
          throw new Error("Документ удалён или относится к другой поездке.");
        if (!Array.isArray(selection.names) || selection.names.length > 50)
          throw new Error("В документе можно подтвердить до 50 участников.");
        const people = new Map(
          (doc.people ?? [])
            .filter((person) => memberIds.has(person.memberId))
            .map((person) => [normalizePersonName(person.name), person]),
        );
        for (const requested of selection.names) {
          const name = confirmedName(requested.name);
          const key = normalizePersonName(name);
          const matches = matchingPersonIds(name, members, aliases);
          if (!requested.memberId && matches.length > 1)
            throw new Error(
              "Найдены повторы участника. Выберите его явно или объедините повторы во вкладке «Люди».",
            );
          let memberId = requested.memberId ?? matches[0];
          if (
            requested.memberId !== undefined &&
            !memberIds.has(requested.memberId)
          )
            throw new Error("Участник для сопоставления не найден.");
          if (
            requested.memberId &&
            matches.length &&
            !matches.includes(requested.memberId)
          )
            throw new Error("Это имя уже связано с другим участником.");
          if (
            memberId &&
            people.has(key) &&
            people.get(key)!.memberId !== memberId
          )
            throw new Error(
              "Это имя в документе уже связано с другим участником. Сначала объедините повторы.",
            );
          if (!memberId) {
            if (members.length >= 50)
              throw new Error(
                "В одной поездке можно сохранить до 50 участников.",
              );
            memberId = crypto.randomUUID();
            members.push({ id: memberId, name });
            memberIds.add(memberId);
          }
          aliases.push({ name, memberId });
          people.set(key, people.get(key) ?? { name, memberId });
          if (people.size > 50)
            throw new Error("В документе можно подтвердить до 50 участников.");
          for (const event of events) {
            if (
              (doc.eventId === event.id || doc.eventIds?.includes(event.id)) &&
              !event.memberIds.includes(memberId)
            )
              event.memberIds.push(memberId);
          }
        }
        const updated = { ...doc, people: [...people.values()] };
        validateStoredDocument(updated);
        documents.set(doc.id, updated);
        changed.add(doc.id);
      }
      const updated = nextRevision(
        parseTrip({ ...trip, members, events }),
        source,
      );
      for (const id of changed) await documentStore.put(documents.get(id)!);
      await tx.objectStore("trips").put(updated);
      await tx.done;
      return updated;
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

  /** Explicitly retain one identity; never infer or mutate cloud account bindings. */
  async function mergePeople(
    tripId: string,
    keepId: string,
    mergeIds: string[],
  ): Promise<Trip> {
    if (
      !Array.isArray(mergeIds) ||
      !mergeIds.length ||
      mergeIds.length > 49 ||
      new Set(mergeIds).size !== mergeIds.length ||
      mergeIds.includes(keepId) ||
      typeof keepId !== "string" ||
      mergeIds.some((id) => typeof id !== "string")
    )
      throw new Error("Выберите разных участников для объединения.");
    const db = await database();
    const tx = db.transaction(["trips", "documents"], "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const stored = await tx.objectStore("trips").get(tripId);
      if (!stored) throw new Error("Поездка не найдена.");
      const trip = parseTrip(stored);
      const survivor = trip.members.find((member) => member.id === keepId);
      const removed = new Set(mergeIds);
      const key = survivor && personNameOrderKey(survivor.name);
      if (
        !survivor ||
        !key?.startsWith("full:") ||
        mergeIds.some((id) => {
          const member = trip.members.find((person) => person.id === id);
          return !member || personNameOrderKey(member.name) !== key;
        })
      )
        throw new Error(
          "Список участников изменился или имена не совпадают. Проверьте повторы ещё раз.",
        );
      const merged = parseTrip({
        ...trip,
        members: trip.members.filter((member) => !removed.has(member.id)),
        events: trip.events.map((event) => ({
          ...event,
          memberIds: [
            ...new Set(
              event.memberIds.map((id) => (removed.has(id) ? keepId : id)),
            ),
          ],
        })),
        // Costs of a merged duplicate move to the person who stays.
        ...(trip.expenses
          ? {
              expenses: trip.expenses.map((expense) => ({
                ...expense,
                paidBy: removed.has(expense.paidBy) ? keepId : expense.paidBy,
                splitAmong: [
                  ...new Set(
                    expense.splitAmong.map((id) =>
                      removed.has(id) ? keepId : id,
                    ),
                  ),
                ],
              })),
            }
          : {}),
      });
      const updated = nextRevision(merged, stored);
      const documents = tx.objectStore("documents");
      for (const document of await documents.index("by-trip").getAll(tripId)) {
        if (!document.people?.some((person) => removed.has(person.memberId)))
          continue;
        const aliases = new Map<string, { name: string; memberId: string }>();
        for (const person of document.people) {
          const nameKey = normalizePersonName(person.name);
          const memberId = removed.has(person.memberId)
            ? keepId
            : person.memberId;
          const existing = aliases.get(nameKey);
          if (existing && existing.memberId !== memberId)
            throw new Error(
              "Имя в документе связано с разными участниками. Проверьте список.",
            );
          aliases.set(nameKey, existing ?? { ...person, memberId });
        }
        const changed = { ...document, people: [...aliases.values()] };
        validateStoredDocument(changed);
        await documents.put(changed);
      }
      await tx.objectStore("trips").put(updated);
      await tx.done;
      return updated;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* Already completed or aborted. */
      }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }

  /** Map points the user confirmed, keyed by normalized address. */
  async function loadRememberedPlaces(): Promise<unknown> {
    const db = await database();
    return db.get("settings", REMEMBERED_PLACES_KEY);
  }

  async function rememberPlace(
    key: string,
    place: { lat: number; lon: number; label: string },
  ): Promise<void> {
    const db = await database();
    const transaction = db.transaction("settings", "readwrite");
    const stored = await transaction.store.get(REMEMBERED_PLACES_KEY);
    const current = typeof stored === "object" && stored !== null ? stored : {};
    const { [key]: _previous, ...others } = current;
    const kept = Object.entries(others).slice(-(MAX_REMEMBERED_PLACES - 1));
    await transaction.store.put(
      Object.fromEntries([...kept, [key, place]]),
      REMEMBERED_PLACES_KEY,
    );
    await transaction.done;
  }

  /** Local trip that holds this account's saved copy of a shared room plan. */
  async function getRoomCopy(roomId: string): Promise<string | undefined> {
    const db = await database();
    const copies = await db.get("settings", ROOM_COPIES_KEY);
    const tripId =
      typeof copies === "object" && copies !== null
        ? copies[roomId]
        : undefined;
    return typeof tripId === "string" ? tripId : undefined;
  }

  /** Shared rooms whose plan this local trip holds, own rooms included. */
  async function getTripRooms(tripId: string): Promise<string[]> {
    const db = await database();
    const copies = await db.get("settings", ROOM_COPIES_KEY);
    if (typeof copies !== "object" || copies === null) return [];
    return Object.keys(copies).filter((roomId) => copies[roomId] === tripId);
  }

  async function setRoomCopy(roomId: string, tripId: string): Promise<void> {
    const db = await database();
    const transaction = db.transaction("settings", "readwrite");
    const stored = await transaction.store.get(ROOM_COPIES_KEY);
    const copies = typeof stored === "object" && stored !== null ? stored : {};
    await transaction.store.put(
      { ...copies, [roomId]: tripId },
      ROOM_COPIES_KEY,
    );
    await transaction.done;
  }

  /** The organizer's plan whose changes were already read on this device. */
  async function getSeenPlan(roomId: string): Promise<Trip | undefined> {
    const db = await database();
    const stored = await db.get("settings", `${SEEN_PLAN_KEY}${roomId}`);
    if (typeof stored !== "object" || stored === null) return undefined;
    try {
      return parseTrip(stored);
    } catch {
      return undefined;
    }
  }

  async function setSeenPlan(roomId: string, plan: Trip): Promise<void> {
    const db = await database();
    await db.put("settings", { ...plan }, `${SEEN_PLAN_KEY}${roomId}`);
  }

  async function getExpenseBook(roomId: string): Promise<ExpenseBook> {
    const db = await database();
    return parseBook(await db.get("settings", `${EXPENSE_BOOK_KEY}${roomId}`));
  }

  /** Rooms with expenses entered here that the server has not got yet. */
  async function getUnsentExpenseRooms(): Promise<string[]> {
    const db = await database();
    const keys = await db.getAllKeys(
      "settings",
      IDBKeyRange.bound(EXPENSE_BOOK_KEY, `${EXPENSE_BOOK_KEY}\uffff`),
    );
    const rooms = keys.map((key) => key.slice(EXPENSE_BOOK_KEY.length));
    const books = await Promise.all(rooms.map(getExpenseBook));
    return rooms.filter(
      (_, index) =>
        !books[index].gone &&
        books[index].pending.some(
          (op) => !op.problem || op.problem === "invalid",
        ),
    );
  }

  /** Read, change and write in one step: other tabs and rounds do the same. */
  async function updateExpenseBook(
    roomId: string,
    change: (book: ExpenseBook) => ExpenseBook,
  ): Promise<ExpenseBook> {
    const db = await database();
    const key = `${EXPENSE_BOOK_KEY}${roomId}`;
    const transaction = db.transaction("settings", "readwrite");
    const current = parseBook(await transaction.store.get(key));
    const next = change(current);
    if (next !== current) await transaction.store.put({ ...next }, key);
    await transaction.done;
    return next;
  }

  /** "Who am I" and the "only mine" filter, saved per trip on this device. */
  async function getSelfChoice(tripId: string): Promise<SelfChoice> {
    const db = await database();
    const choices = await db.get("settings", SELF_CHOICES_KEY);
    return parseSelfChoice(
      typeof choices === "object" && choices !== null
        ? choices[tripId]
        : undefined,
    );
  }

  async function setSelfChoice(
    tripId: string,
    choice: SelfChoice,
  ): Promise<void> {
    const db = await database();
    const transaction = db.transaction("settings", "readwrite");
    const stored = await transaction.store.get(SELF_CHOICES_KEY);
    const choices = typeof stored === "object" && stored !== null ? stored : {};
    await transaction.store.put(
      { ...choices, [tripId]: parseSelfChoice(choice) },
      SELF_CHOICES_KEY,
    );
    await transaction.done;
  }

  /** When this trip was last fully backed up on this device. */
  async function getBackupInfo(tripId: string): Promise<BackupInfo> {
    const db = await database();
    const backups = await db.get("settings", BACKUPS_KEY);
    return parseBackupInfo(
      typeof backups === "object" && backups !== null
        ? backups[tripId]
        : undefined,
    );
  }

  async function updateBackupInfo(
    tripId: string,
    patch: BackupInfo,
  ): Promise<BackupInfo> {
    const db = await database();
    const transaction = db.transaction("settings", "readwrite");
    const stored = await transaction.store.get(BACKUPS_KEY);
    const backups = typeof stored === "object" && stored !== null ? stored : {};
    const next = parseBackupInfo({
      ...parseBackupInfo(backups[tripId]),
      ...patch,
    });
    await transaction.store.put({ ...backups, [tripId]: next }, BACKUPS_KEY);
    await transaction.done;
    return next;
  }

  async function loadTrips(): Promise<Trip[]> {
    const db = await database();
    return db.getAll("trips");
  }

  /** One consistent snapshot, including concurrent writes from other tabs. */
  async function tripSnapshot(id: string) {
    const db = await database();
    const tx = db.transaction(["trips", "documents"], "readonly");
    const [trip, documents] = await Promise.all([
      tx.objectStore("trips").get(id),
      tx.objectStore("documents").index("by-trip").getAll(id),
    ]);
    await tx.done;
    if (!trip) throw new Error("Поездка не найдена.");
    return { trip, documents };
  }

  /** Restore only a new copy; an invalid attachment cannot leave a partial trip. */
  async function restoreTripCopy(trip: Trip, documents: StoredDocument[]) {
    const validated = parseTrip(trip);
    if (new Set(documents.map((doc) => doc.id)).size !== documents.length)
      throw new Error("Повторяющиеся документы.");
    for (const doc of documents) {
      validateStoredDocument(doc);
      if (doc.tripId !== trip.id) throw new Error("Документ другой поездки.");
      assertDocumentLinks(validated, doc);
    }
    const db = await database();
    const tx = db.transaction(["trips", "documents"], "readwrite");
    void tx.done.catch(() => undefined);
    try {
      await tx.objectStore("trips").add(validated);
      await Promise.all(
        documents.map((doc) => tx.objectStore("documents").add(doc)),
      );
      await tx.done;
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

  /**
   * Delete for sync, only if the trip was not edited since sync saw it. The
   * trip and its files go to this device's trash, like a local deletion.
   */
  async function removeTripIfUnchanged(
    id: string,
    expected: number,
  ): Promise<void> {
    const db = await database();
    const transaction = db.transaction(
      ["trips", "documents", "settings"],
      "readwrite",
    );
    void transaction.done.catch(() => undefined);
    const current = await transaction.objectStore("trips").get(id);
    if (current && (current.revision ?? 0) !== expected) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      throw new LocalChangedError();
    }
    await moveTripToTrash(transaction, id);
    await transaction.done;
  }

  /** Move the trip and its files to this device's trash. */
  async function removeTrip(id: string): Promise<void> {
    const db = await database();
    const transaction = db.transaction(
      ["trips", "documents", "settings"],
      "readwrite",
    );
    void transaction.done.catch(() => undefined);
    await moveTripToTrash(transaction, id);
    await transaction.done;
  }

  function validateStoredDocument(document: StoredDocument): void {
    validateDocument(document);
    validateDocument({ type: document.blob.type, size: document.blob.size });
    if (
      document.addedAt !== undefined &&
      (!Number.isSafeInteger(document.addedAt) || document.addedAt < 0)
    )
      throw new Error("Некорректное время загрузки документа.");
    if (
      document.size !== document.blob.size ||
      document.type !== document.blob.type
    ) {
      throw new Error("Размер или тип документа не соответствует файлу.");
    }
    if (
      document.eventIds &&
      (document.eventIds.length > 1000 ||
        document.eventIds.some((id) => typeof id !== "string" || !id))
    ) {
      throw new Error("Некорректные ссылки на события документа.");
    }
    if (document.people) {
      if (!Array.isArray(document.people) || document.people.length > 50)
        throw new Error("Некорректные участники документа.");
      const names = new Set<string>();
      for (const person of document.people) {
        const name = confirmedName(person.name);
        if (
          typeof person.memberId !== "string" ||
          !person.memberId ||
          person.memberId.length > 100 ||
          names.has(normalizePersonName(name))
        )
          throw new Error("Некорректные участники документа.");
        names.add(normalizePersonName(name));
      }
    }
  }

  function assertDocumentLinks(
    trip: Trip | undefined,
    document: StoredDocument,
  ): asserts trip is Trip {
    if (
      !trip ||
      [document.eventId, ...(document.eventIds ?? [])].some(
        (id) => id && !trip.events.some((event) => event.id === id),
      ) ||
      document.people?.some(
        (person) =>
          !trip?.members.some((member) => member.id === person.memberId),
      )
    ) {
      throw new Error("Поездка или событие для документа не найдены.");
    }
  }

  async function saveDocument(document: StoredDocument): Promise<void> {
    validateStoredDocument(document);
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    const trip = await transaction.objectStore("trips").get(document.tripId);
    try {
      assertDocumentLinks(trip, document);
    } catch (error) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      throw error;
    }
    await transaction.objectStore("documents").put(document);
    await transaction.done;
  }

  /** Attach a stored document to one more event of its trip. */
  async function linkDocument(id: string, eventId: string): Promise<void> {
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    const documents = transaction.objectStore("documents");
    const document = await documents.get(id);
    if (!document) throw new Error("Документ не найден на этом устройстве.");
    const linked: StoredDocument = {
      ...document,
      eventId: document.eventId ?? eventId,
      eventIds: [...new Set([...linkedEventIds(document), eventId])],
    };
    assertDocumentLinks(
      await transaction.objectStore("trips").get(document.tripId),
      linked,
    );
    await documents.put(linked);
    await transaction.done;
  }

  /** Newest uploads first; older documents without a time follow by name. */
  async function listDocuments(tripId: string): Promise<StoredDocument[]> {
    const db = await database();
    const documents = await db.getAllFromIndex("documents", "by-trip", tripId);
    return documents.sort(
      (a, b) =>
        (b.addedAt ?? 0) - (a.addedAt ?? 0) ||
        a.name.localeCompare(b.name, "ru"),
    );
  }

  async function getDocument(id: string): Promise<StoredDocument | undefined> {
    const db = await database();
    return db.get("documents", id);
  }

  async function removeDocument(id: string): Promise<void> {
    const db = await database();
    const transaction = db.transaction("documents", "readwrite");
    await Promise.all([transaction.store.delete(id), transaction.done]);
  }

  async function removeEvent(trip: Trip, eventId: string): Promise<Trip> {
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    const current = await transaction.objectStore("trips").get(trip.id);
    if (!current) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      throw new Error("Поездка не найдена.");
    }
    const updated = nextRevision(
      parseTrip({
        ...current,
        events: current.events.filter((event) => event.id !== eventId),
      }),
      current,
    );
    const documents = transaction.objectStore("documents");
    const linked = await documents.index("by-trip").getAll(trip.id);
    await Promise.all([
      transaction.objectStore("trips").put(updated),
      ...linked
        .filter(
          (document) =>
            document.eventId === eventId ||
            document.eventIds?.includes(eventId),
        )
        .map((document) => {
          const detached = { ...document };
          if (detached.eventIds)
            detached.eventIds = detached.eventIds.filter(
              (id) => id !== eventId,
            );
          if (detached.eventId === eventId) {
            delete detached.eventId;
            if (detached.eventIds?.length)
              detached.eventId = detached.eventIds[0];
          }
          if (
            detached.recognition?.status === "completed" &&
            detached.recognition.result
          ) {
            detached.recognition = {
              ...detached.recognition,
              status: "needs_review",
              message:
                "Событие удалено из плана. Проверьте данные, чтобы добавить его снова.",
            };
          }
          return documents.put(detached);
        }),
    ]);
    await transaction.done;
    return updated;
  }

  /** Fingerprint dedupe and write share one transaction, including simultaneous tabs. */
  async function saveUploadedDocument(
    document: StoredDocument,
  ): Promise<{ document: StoredDocument; duplicate: boolean }> {
    validateStoredDocument(document);
    if (!document.fingerprint || !/^[a-f0-9]{64}$/.test(document.fingerprint))
      throw new Error("Не удалось проверить содержимое документа.");
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    try {
      const trip = await transaction.objectStore("trips").get(document.tripId);
      assertDocumentLinks(trip, document);
      const documents = transaction.objectStore("documents");
      const existing = (
        await documents.index("by-trip").getAll(document.tripId)
      ).find((item) => item.fingerprint === document.fingerprint);
      if (existing) {
        // Uploading from a different event links the existing file without discarding its old associations.
        const links = [
          ...new Set(
            [
              existing.eventId,
              ...(existing.eventIds ?? []),
              document.eventId,
              ...(document.eventIds ?? []),
            ].filter((id): id is string => !!id),
          ),
        ];
        const merged = {
          ...existing,
          ...(links.length
            ? { eventId: existing.eventId ?? links[0], eventIds: links }
            : {}),
        };
        await documents.put(merged);
        await transaction.done;
        return { document: merged, duplicate: true };
      }
      if (await documents.get(document.id))
        throw new Error("Документ с таким идентификатором уже существует.");
      await documents.put(document);
      await transaction.done;
      return { document, duplicate: false };
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* Already completed or aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  async function beginRecognition(
    id: string,
  ): Promise<{ document: StoredDocument; attemptId: string }> {
    const db = await database();
    const transaction = db.transaction("documents", "readwrite");
    void transaction.done.catch(() => undefined);
    try {
      const document = await transaction.store.get(id);
      if (!document) throw new Error("Документ не найден на этом устройстве.");
      const now = Date.now();
      if (
        document.recognition?.status === "queued" ||
        (document.recognition?.cloudJobId &&
          document.recognition.status === "processing")
      )
        throw new Error(
          "Документ уже ждёт распознавания. Дождитесь результата.",
        );
      if (
        document.recognition?.status === "processing" &&
        document.recognition.startedAt &&
        now - document.recognition.startedAt < RECOGNITION_RETRY_DELAY_MS
      )
        throw new Error("Распознавание уже выполняется. Подождите немного.");
      const attemptId = crypto.randomUUID();
      const updated: StoredDocument = {
        ...document,
        recognition: {
          ...document.recognition,
          status: "processing",
          message: "Распознаём билеты и бронирования…",
          attemptId,
          startedAt: now,
          cloudJobId: undefined,
          cloudUserId: undefined,
        },
      };
      await transaction.store.put(updated);
      await transaction.done;
      return { document: updated, attemptId };
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* Already completed or aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  /** Bind before upload/enqueue so a lost HTTP response cannot orphan a queued job. */
  async function queueCloudRecognition(
    id: string,
    attemptId: string,
    jobId: string,
    userId: string,
  ): Promise<void> {
    const db = await database();
    const tx = db.transaction("documents", "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const document = await tx.store.get(id);
      if (
        !document ||
        document.recognition?.attemptId !== attemptId ||
        document.recognition.status !== "processing"
      )
        throw new Error("Попытка распознавания устарела.");
      await tx.store.put({
        ...document,
        recognition: {
          ...document.recognition,
          status: "queued",
          cloudJobId: jobId,
          cloudUserId: userId,
          message:
            "Ожидает распознавания на компьютере. Компьютер должен быть включён.",
        },
      });
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {}
      await tx.done.catch(() => undefined);
      throw error;
    }
  }

  async function updateCloudRecognition(
    id: string,
    attemptId: string,
    jobId: string,
    status: "queued" | "processing" | "failed",
    message?: string,
  ): Promise<void> {
    const db = await database();
    const tx = db.transaction("documents", "readwrite");
    void tx.done.catch(() => undefined);
    try {
      const document = await tx.store.get(id);
      if (
        document?.recognition?.attemptId === attemptId &&
        document.recognition.cloudJobId === jobId &&
        ["queued", "processing"].includes(document.recognition.status)
      ) {
        await tx.store.put({
          ...document,
          recognition: {
            ...document.recognition,
            status,
            message: (
              message ??
              (status === "processing"
                ? "Компьютер распознаёт документ…"
                : status === "failed"
                  ? "Не удалось распознать документ. Можно повторить попытку."
                  : "Ожидает распознавания на компьютере.")
            ).slice(0, 500),
          },
        });
      }
      await tx.done;
    } catch (error) {
      try {
        tx.abort();
      } catch {}
      await tx.done.catch(() => undefined);
      throw error;
    }
  }

  async function applyRecognition(
    id: string,
    attemptId: string,
    raw: RecognitionResult,
    options: ImportOptions = {},
    expectedCloud?: { jobId: string; userId: string },
  ): Promise<{
    trip: Trip;
    document: StoredDocument;
    added: number;
    duplicates: number;
  }> {
    const result = recognitionResponseSchema.parse(raw);
    const db = await database();
    const transaction = db.transaction(["trips", "documents"], "readwrite");
    void transaction.done.catch(() => undefined);
    try {
      const documents = transaction.objectStore("documents");
      const document = await documents.get(id);
      if (!document)
        throw new Error("Документ был удалён. События не добавлены.");
      if (document.recognition?.attemptId !== attemptId)
        throw new Error(
          "Результат устарел. Используйте последнюю попытку распознавания.",
        );
      const trip = await transaction.objectStore("trips").get(document.tripId);
      if (!trip) throw new Error("Поездка была удалена. События не добавлены.");
      if (expectedCloud) {
        if (
          document.recognition?.cloudJobId !== expectedCloud.jobId ||
          document.recognition.cloudUserId !== expectedCloud.userId
        )
          throw new Error("Результат относится к другому облачному заданию.");
        // The read/write transaction serializes browser tabs. Only a pending
        // matching job may auto-import; terminal/manual state is never replayed.
        if (!["queued", "processing"].includes(document.recognition.status)) {
          await transaction.done;
          return { trip, document, added: 0, duplicates: 0 };
        }
      }
      const aliases = (
        await documents.index("by-trip").getAll(trip.id)
      ).flatMap((source) => source.people ?? []);
      const plan = buildImportPlan(trip, result.events, options, aliases);
      const links = [
        ...new Set(
          [
            document.eventId,
            ...(document.eventIds ?? []),
            ...plan.eventIds,
          ].filter(
            (eventId): eventId is string =>
              !!eventId &&
              plan.trip.events.some((event) => event.id === eventId),
          ),
        ),
      ];
      const status = plan.needsReview
        ? "needs_review"
        : result.events.length === 0
          ? "empty"
          : "completed";
      const message = plan.needsReview
        ? plan.reasons.join(" ")
        : result.events.length === 0
          ? "Билеты или бронирования в документе не найдены."
          : plan.added
            ? `Добавлено событий: ${plan.added}. Проверьте даты и время в плане.`
            : "События уже есть в плане. Документ привязан к ним.";
      const updated: StoredDocument = {
        ...document,
        eventIds: links,
        recognition: {
          ...document.recognition,
          status,
          message: message.slice(0, 500),
          result,
        },
      };
      if (!updated.eventId && links.length) updated.eventId = links[0];
      // Only a changed plan gets a new revision; open forms stay valid otherwise.
      const planChanged = JSON.stringify(plan.trip) !== JSON.stringify(trip);
      const savedTrip = planChanged ? nextRevision(plan.trip, trip) : trip;
      if (planChanged) await transaction.objectStore("trips").put(savedTrip);
      await documents.put(updated);
      await transaction.done;
      return {
        trip: savedTrip,
        document: updated,
        added: plan.added,
        duplicates: plan.duplicates,
      };
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        /* Already completed or aborted. */
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  async function failRecognition(
    id: string,
    attemptId: string,
    message: string,
  ): Promise<void> {
    const db = await database();
    const transaction = db.transaction("documents", "readwrite");
    void transaction.done.catch(() => undefined);
    const document = await transaction.store.get(id);
    if (
      document?.recognition?.attemptId === attemptId &&
      document.recognition.status === "processing"
    ) {
      await transaction.store.put({
        ...document,
        recognition: {
          ...document.recognition,
          status: "failed",
          message: message.slice(0, 500),
        },
      });
    }
    await transaction.done;
  }

  return {
    initializeTrips,
    saveTrip,
    loadRememberedPlaces,
    rememberPlace,
    getRoomCopy,
    getTripRooms,
    setRoomCopy,
    getSeenPlan,
    setSeenPlan,
    getExpenseBook,
    getUnsentExpenseRooms,
    updateExpenseBook,
    getSelfChoice,
    setSelfChoice,
    getBackupInfo,
    updateBackupInfo,
    applyRemoteTrip,
    getSyncState,
    setSyncState,
    confirmDocumentPeople,
    mergePeople,
    loadPeopleDirectory,
    changePeopleDirectory,
    loadCityDirectory,
    changeCityDirectory,
    applyRemotePeople,
    getPeopleSyncState,
    setPeopleSyncState,
    loadTrips,
    tripSnapshot,
    restoreTripCopy,
    removeTrip,
    removeTripIfUnchanged,
    ...trash,
    saveDocument,
    linkDocument,
    listDocuments,
    getDocument,
    removeDocument,
    removeEvent,
    saveUploadedDocument,
    beginRecognition,
    queueCloudRecognition,
    updateCloudRecognition,
    applyRecognition,
    failRecognition,
  };
}

export type AccountStorage = ReturnType<typeof createAccountStorage>;
