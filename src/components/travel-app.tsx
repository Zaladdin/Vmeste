"use client";
import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import {
  daysOfTrip,
  exportTrip,
  importTrip,
  MAX_PLAN_BYTES,
  pickCurrentTrip,
  sortTrips,
  type Trip,
  type TripEvent,
  type StoredDocument,
} from "@/lib/model";
import { useAccountStorage } from "./account-storage";
import { TripConflictError } from "@/lib/storage";
import { TripEditor, EventEditor, MembersEditor } from "./editors";
import { Dialog } from "./dialog";
import { Places } from "./timeline";
import { Documents } from "./documents";
import { useCloudRecognition } from "./use-cloud-recognition";
import { Tickets, Accommodation, People } from "./trip-sections";
import { copyFileKind, createBackup, restoreBackup } from "@/lib/backup";
import { countOf } from "@/lib/plural";
import { AppAccess } from "./app-access";
import { useCloudAccount } from "./cloud-account";
import { RoomsHub } from "./rooms";
import { PeopleDirectoryView } from "./people-directory";
import { CitiesView } from "./cities-view";
import { GroupOverviewView } from "./group-overview-view";
import { MineFilter } from "./mine-filter";
import { Expenses } from "./expenses";
import { PlanPanel } from "./plan-panel";
import { BackupReminder } from "./backup-reminder";
import { useBackupReminder } from "./use-backup-reminder";
import {
  AboutDialog,
  SaveCopyDialog,
  AccountMenu,
  DeleteTripDialog,
  EmptyTrips,
  MoreMenu,
} from "./workspace-dialogs";
import { TrashDialog } from "./trash-dialog";
import { useOfflineShell } from "./use-offline-shell";
import { useSelfChoice } from "./use-self-choice";
import { syncStatusText, useTripSync } from "./use-trip-sync";
import { openDocument } from "@/lib/open-document";
import { downloadBlob } from "@/lib/download";
import { tripCalendar } from "@/lib/ics";
import { documentCategory } from "@/lib/document-filter";
import { TRASH_DAYS } from "@/lib/trip-trash";
import type { TripRoom } from "@/lib/room-client";
import { AtlasMap } from "./atlas-map";
import {
  AtlasHeader,
  AtlasNavigation,
  AtlasTravelers,
  type AtlasTab,
} from "./atlas-chrome";
import { atlasDate, initialAtlasDay } from "@/lib/atlas-day";

type Tab = AtlasTab;
type Editor =
  | { type: "trip"; item?: Trip }
  | {
      type: "event";
      item?: TripEvent;
      kind?: TripEvent["kind"];
      /** Link this document to the new event once it is saved. */
      documentId?: string;
    }
  | { type: "members" }
  | { type: "delete" }
  | { type: "about" }
  | { type: "account" }
  | { type: "more" }
  | { type: "save-copy" }
  | { type: "trash" }
  | null;
const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Не удалось сохранить данные. Проверьте доступность хранилища браузера.";
/** Today's date on this device, YYYY-MM-DD. */
const localToday = () => new Date().toLocaleDateString("sv-SE");
const BUSY_RECOGNITION =
  "Дождитесь завершения распознавания документов, затем сохраните изменения.";
const BUSY_SAVING = "Дождитесь сохранения предыдущего изменения";
const TOAST_MS = 5000;

export function TravelApp() {
  return (
    <AppAccess>
      <TravelWorkspace />
    </AppAccess>
  );
}

function TravelWorkspace() {
  const account = useCloudAccount();
  const storage = useAccountStorage();
  const {
    initializeTrips,
    loadTrips,
    saveTrip,
    removeTrip,
    restoreFromTrash,
    linkDocument,
    listDocuments,
    removeEvent,
    getRoomCopy,
    setRoomCopy,
    setSelfChoice,
  } = storage;
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeId, setActiveId] = useState("");
  const [tab, setTab] = useState<Tab>("plan");
  const [date, setDate] = useState("");
  const [editor, setEditor] = useState<Editor>(null);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [docEvent, setDocEvent] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [citiesOpen, setCitiesOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const offlineReady = useOfflineShell();
  const copyInput = useRef<HTMLInputElement>(null);
  const mutation = useRef(false);
  const activeIdRef = useRef("");
  const recognitionCount = useRef(0);
  const documentOperation = useRef(false);
  function activate(id: string) {
    activeIdRef.current = id;
    setActiveId(id);
  }
  const trip = trips.find((t) => t.id === activeId);
  const self = useSelfChoice(trip, storage);
  const reminder = useBackupReminder(
    trip,
    documents.length,
    localToday(),
    storage,
  );
  const backup = reminder.state;
  const shown = self.viewTrip ?? trip;
  const mineFilter = trip ? (
    <MineFilter
      trip={trip}
      memberId={self.me}
      active={self.onlyMine}
      onToggle={(active) =>
        self.update({ memberId: self.me, onlyMine: active })
      }
      onPick={(memberId) => self.update({ memberId, onlyMine: true })}
    />
  ) : null;

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 900px)");
    const collapseOnDesktop = () => {
      if (desktop.matches) setPanelExpanded(false);
    };
    collapseOnDesktop();
    desktop.addEventListener("change", collapseOnDesktop);
    return () => desktop.removeEventListener("change", collapseOnDesktop);
  }, []);

  useEffect(() => {
    let cancelled = false;
    initializeTrips()
      .then((items) => {
        if (cancelled) return;
        const first = pickCurrentTrip(items, localToday());
        setTrips(sortTrips(items));
        activate(first?.id ?? "");
        setDate(first ? initialAtlasDay(first) : "");
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setDocuments([]);
    setDocumentsLoading(Boolean(activeId));
    if (activeId)
      listDocuments(activeId)
        .then((items) => {
          if (!cancelled) setDocuments(items);
        })
        .catch((e) => {
          if (!cancelled) setError(errorText(e));
        })
        .finally(() => {
          if (!cancelled) setDocumentsLoading(false);
        });
    return () => {
      cancelled = true;
    };
  }, [activeId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  /** One write at a time, never while recognition is applying its results. */
  async function exclusive<T>(write: () => Promise<T>): Promise<T> {
    if (recognitionCount.current > 0) throw new Error(BUSY_RECOGNITION);
    if (mutation.current) throw new Error(BUSY_SAVING);
    mutation.current = true;
    setBusy(true);
    try {
      return await write();
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  function replaceTrip(saved: Trip) {
    setTrips((current) =>
      sortTrips(
        current.some((t) => t.id === saved.id)
          ? current.map((t) => (t.id === saved.id ? saved : t))
          : [...current, saved],
      ),
    );
  }
  async function commit(next: Trip): Promise<Trip> {
    try {
      const saved = await exclusive(() => saveTrip(next));
      replaceTrip(saved);
      setToast("Изменения сохранены на этом устройстве");
      return saved;
    } catch (error) {
      // Another tab saved first: show its version so the edit is redone on fresh data.
      if (error instanceof TripConflictError)
        setTrips(sortTrips(await loadTrips()));
      throw error;
    }
  }
  function selectTrip(next: Trip) {
    setEditor(null);
    activate(next.id);
    setDate(initialAtlasDay(next));
    setPanelExpanded(false);
    setTab("plan");
    setDocEvent(undefined);
    setError("");
  }
  async function refreshDocuments() {
    if (trip) {
      const items = await listDocuments(trip.id);
      if (activeIdRef.current === trip.id) setDocuments(items);
    }
  }
  function recognitionProcessing(processing: boolean) {
    recognitionCount.current = Math.max(
      0,
      recognitionCount.current + (processing ? 1 : -1),
    );
  }
  function recognitionImported(updated: Trip) {
    setTrips((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  }
  async function saveEvent(item: TripEvent, documentId?: string) {
    if (!trip) return;
    await commit({
      ...trip,
      events: [...trip.events.filter((e) => e.id !== item.id), item],
    });
    setDate(item.date);
    if (!documentId) return;
    // The event is saved: a failed link must not make the form save it twice.
    try {
      await linkDocument(documentId, item.id);
      await refreshDocuments();
      setToast("Событие добавлено, документ прикреплён.");
    } catch (e) {
      setError(
        `Событие добавлено, но документ не прикрепился. ${errorText(e)}`,
      );
    }
  }
  async function deleteEvent(id: string) {
    if (!trip) return;
    const updated = await exclusive(() => removeEvent(trip, id));
    replaceTrip(updated);
    await refreshDocuments();
    setToast("Событие удалено, документы остались в поездке");
  }
  function download() {
    if (!trip) return;
    try {
      downloadBlob(
        new Blob([exportTrip(trip)], { type: "application/json" }),
        `vmeste-${trip.startDate}.json`,
      );
      setToast("План сохранён в файл. Документы в него не входят.");
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Calendar file for the events on screen (respects "only mine"). */
  function downloadCalendar() {
    if (!shown) return;
    try {
      if (!shown.events.length) throw new Error("В плане пока нет событий.");
      downloadBlob(
        new Blob([tripCalendar(shown)], {
          type: "text/calendar;charset=utf-8",
        }),
        `vmeste-${shown.startDate}.ics`,
      );
      setToast(
        `Файл календаря готов: ${countOf(shown.events.length, { one: "событие", few: "события", many: "событий" })} с напоминаниями. Откройте его, чтобы добавить в календарь.`,
      );
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function uploadPlan(file?: File) {
    if (!file) return;
    try {
      if (file.size > MAX_PLAN_BYTES)
        throw new Error("Файл плана должен быть не больше 16 МБ");
      const next = importTrip(await file.text());
      await commit(next);
      selectTrip(next);
      setToast("План открыт отдельной поездкой.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      if (copyInput.current) copyInput.current.value = "";
    }
  }
  async function downloadBackup() {
    if (!trip || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    try {
      downloadBlob(
        await createBackup(trip.id, storage),
        `vmeste-backup-${trip.startDate}.json`,
      );
      setToast("Копия поездки с документами сохранена.");
      reminder.recordBackup(trip.revision ?? 0);
    } catch (e) {
      setError(errorText(e));
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  async function uploadBackup(file?: File) {
    if (!file || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    try {
      const { trip: restored, warning } = await restoreBackup(file, storage);
      setTrips((current) => sortTrips([...current, restored]));
      selectTrip(restored);
      setToast(
        warning
          ? `Поездка и документы восстановлены отдельной копией. ${warning}`
          : "Поездка и документы восстановлены отдельной копией.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      mutation.current = false;
      setBusy(false);
      if (copyInput.current) copyInput.current.value = "";
    }
  }
  /** One entry point for both kinds of saved copy: the file says which it is. */
  async function openCopy(file?: File) {
    if (!file) return;
    try {
      if ((await copyFileKind(file)) === "backup") await uploadBackup(file);
      else await uploadPlan(file);
    } catch (e) {
      setError(errorText(e));
      if (copyInput.current) copyInput.current.value = "";
    }
  }
  async function deleteTrip() {
    if (!trip) return;
    try {
      await exclusive(() => removeTrip(trip.id));
      const rest = trips.filter((t) => t.id !== trip.id);
      setTrips((current) => current.filter((item) => item.id !== trip.id));
      if (activeIdRef.current === trip.id) {
        const next = pickCurrentTrip(rest, localToday());
        activate(next?.id ?? "");
        setDate(next ? initialAtlasDay(next) : "");
      }
      setEditor(null);
      setToast(
        `Поездка удалена. Вернуть её можно ${TRASH_DAYS} дней: «Ещё» → «Недавно удалённые».`,
      );
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function restoreTrip(key: string) {
    const restored = await exclusive(() => restoreFromTrash(key));
    replaceTrip(restored);
    selectTrip(restored);
    setToast(`Поездка «${restored.title}» возвращена.`);
  }
  function showFile(documentId: string) {
    void openDocument(() => storage.getDocument(documentId), "view").catch(
      (e) => setError(errorText(e)),
    );
  }
  /** Keep one own copy per shared room; saving again refreshes that copy. */
  async function saveRoomCopy(room: TripRoom): Promise<string> {
    const copyId = await getRoomCopy(room.id);
    const existing = trips.find((item) => item.id === copyId);
    const { revision: _shared, ...plan } = room.trip;
    const copy: Trip = existing
      ? {
          ...plan,
          id: existing.id,
          revision: existing.revision,
          // Room plans carry no expenses: keep the ones noted in this copy.
          ...(existing.expenses ? { expenses: existing.expenses } : {}),
        }
      : { ...plan, id: crypto.randomUUID() };
    const saved = await commit(copy);
    await setRoomCopy(room.id, saved.id);
    // The organizer linked this account to a person: that person is "me".
    const myPerson = room.links.find(
      (link) => link.user_id === account.session?.user.id,
    )?.person_id;
    if (myPerson && !existing)
      await setSelfChoice(saved.id, { memberId: myPerson, onlyMine: false });
    return existing
      ? `Ваша копия «${saved.title}» обновлена по общему плану.`
      : `План «${saved.title}» сохранён в ваши поездки: он доступен на карте и без интернета.`;
  }
  function showDocuments(eventId?: string) {
    setDocEvent(eventId);
    setTab("documents");
  }
  const queue = useCloudRecognition({
    documents,
    userId: account.session?.user.id,
    storage,
    operation: documentOperation,
    saving: mutation,
    callbacks: {
      onRefresh: refreshDocuments,
      onImported: recognitionImported,
      onProcessing: recognitionProcessing,
      onNotice: (message, needsReview) =>
        setToast(
          needsReview
            ? "Документ распознан, но нужна проверка: откройте «Документы» → «Уточнить»."
            : message || "Документ распознан, события добавлены в план.",
        ),
    },
  });
  const sync = useTripSync({
    userId: account.session?.user.id,
    trips,
    storage,
    saving: mutation,
    onChanged: async () => {
      const items = sortTrips(await loadTrips());
      setTrips(items);
      // The open trip was deleted elsewhere, or trips arrived on an empty device.
      if (!items.some((item) => item.id === activeIdRef.current)) {
        const next = pickCurrentTrip(items, localToday());
        activate(next?.id ?? "");
        setDate(next ? initialAtlasDay(next) : "");
      }
    },
    onConflicts: (titles) =>
      setToast(
        `«${titles[0]}» изменили на двух устройствах. Ваша версия сохранена отдельной копией.`,
      ),
  });
  const days = trip ? daysOfTrip(trip.startDate, trip.endDate) : [];
  const selectedDate = days.includes(date) ? date : (trip?.startDate ?? "");

  function navigate(next: Tab) {
    setError("");
    setTab(next);
    setEditor(null);
    setPanelExpanded(false);
    if (next === "documents") setDocEvent(undefined);
  }
  function openRooms() {
    setEditor(null);
    setRoomsOpen(true);
  }
  function pickFile(input: HTMLInputElement | null) {
    setEditor(null);
    input?.click();
  }
  const editEvent = (item: TripEvent) => setEditor({ type: "event", item });
  const today = trip ? atlasDate(trip.timeZone) : "";
  /** The map lives in its own section, opened from "Ещё"; the plan is a plain list. */
  const mapMode = tab === "map" && !!trip;

  return (
    <div
      className={`atlas-shell ${mapMode ? "atlas-map-mode" : "atlas-list-mode"}`}
    >
      <a href="#main-content" className="skip-link">
        К плану поездки
      </a>
      {trip && mapMode ? (
        <div
          className="atlas-map-surface"
          aria-hidden={panelExpanded}
          inert={panelExpanded}
        >
          <AtlasMap
            key={trip.id}
            trip={shown ?? trip}
            date={selectedDate}
            onSelectEvent={(eventId) => {
              const item = trip.events.find((event) => event.id === eventId);
              if (item) editEvent(item);
            }}
          />
        </div>
      ) : null}
      <AtlasHeader
        trips={trips}
        trip={trip}
        accountName={account.session?.user.email?.split("@")[0] ?? "Я"}
        onTrip={selectTrip}
        onAccount={() => setEditor({ type: "account" })}
        onCreate={() => setEditor({ type: "trip" })}
        onHome={() => navigate("plan")}
      />
      {trip && mapMode ? (
        <AtlasTravelers
          trip={trip}
          onPeople={() => navigate("people")}
          onInvite={openRooms}
        />
      ) : null}
      <main
        id="main-content"
        tabIndex={-1}
        className={`atlas-main ${panelExpanded ? "atlas-panel-expanded" : ""}`}
      >
        <input
          ref={copyInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => void openCopy(event.target.files?.[0])}
        />
        {error ? (
          <div className="global-error" role="alert">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="Закрыть сообщение"
              onClick={() => setError("")}
            >
              <X size={17} />
            </button>
          </div>
        ) : null}
        {loading ? (
          <div className="loading-state">
            <p>Открываем ваши поездки…</p>
          </div>
        ) : trip && shown ? (
          <section
            className="atlas-sheet"
            aria-label={
              tab === "plan" || tab === "map"
                ? "Маршрут поездки"
                : "Содержимое поездки"
            }
          >
            {tab === "plan" || tab === "map" ? (
              <PlanPanel
                trip={shown}
                documents={documents}
                days={days}
                date={selectedDate}
                today={today}
                expanded={panelExpanded}
                filter={mineFilter}
                notice={
                  backup && !documentsLoading ? (
                    <BackupReminder
                      state={backup}
                      busy={busy}
                      onBackup={() => void downloadBackup()}
                      onLater={reminder.snooze}
                    />
                  ) : null
                }
                onToggleExpanded={
                  mapMode
                    ? () => setPanelExpanded((current) => !current)
                    : undefined
                }
                onDate={setDate}
                onShowMap={mapMode ? undefined : () => navigate("map")}
                onEvent={editEvent}
                onAddEvent={() => setEditor({ type: "event" })}
                onDocuments={showDocuments}
                onOpenDocument={showFile}
              />
            ) : tab === "tickets" ? (
              <>
                {mineFilter}
                <Tickets
                  trip={shown}
                  documents={documents}
                  onEdit={editEvent}
                  onAdd={() => setEditor({ type: "event", kind: "flight" })}
                  onDocuments={showDocuments}
                  onOpenDocument={showFile}
                />
              </>
            ) : tab === "stays" ? (
              <>
                {mineFilter}
                <Accommodation
                  trip={shown}
                  documents={documents}
                  onEdit={editEvent}
                  onAdd={() => setEditor({ type: "event", kind: "stay" })}
                  onDocuments={showDocuments}
                  onOpenDocument={showFile}
                />
              </>
            ) : tab === "people" ? (
              <People
                trip={trip}
                documents={documents}
                onPeopleApplied={async () => {
                  setTrips(sortTrips(await loadTrips()));
                  await refreshDocuments();
                }}
                onSaveTrip={async (next) => {
                  await commit(next);
                }}
                onEditMembers={() => setEditor({ type: "members" })}
                onOpenRooms={openRooms}
                onEvent={editEvent}
                onDocuments={showDocuments}
              />
            ) : tab === "documents" ? (
              <Documents
                key={`${trip.id}-${docEvent ?? "all"}`}
                trip={trip}
                documents={documents}
                eventId={docEvent}
                onRefresh={refreshDocuments}
                onImported={recognitionImported}
                onProcessing={recognitionProcessing}
                loading={documentsLoading}
                operation={documentOperation}
                queueBusy={queue.applying}
                queueError={queue.queueError}
                onShowAll={() => showDocuments()}
                onAddManually={(document) => {
                  const category = documentCategory(document, trip);
                  setEditor({
                    type: "event",
                    documentId: document.id,
                    kind:
                      category === "tickets"
                        ? "flight"
                        : category === "stays"
                          ? "stay"
                          : undefined,
                  });
                }}
                onPlan={(eventId) => {
                  const item = trip.events.find(
                    (event) => event.id === eventId,
                  );
                  if (item) setDate(item.date);
                  setTab("plan");
                }}
              />
            ) : tab === "expenses" ? (
              <Expenses
                trip={trip}
                me={self.me}
                onSave={async (expenses) => {
                  await commit({ ...trip, expenses });
                }}
                onEditMembers={() => setEditor({ type: "members" })}
              />
            ) : (
              <Places
                trip={trip}
                onEdit={editEvent}
                onAdd={() => setEditor({ type: "event" })}
              />
            )}
          </section>
        ) : (
          <EmptyTrips
            failed={Boolean(error)}
            busy={busy}
            onCreate={() => setEditor({ type: "trip" })}
            onOpenCopy={() => pickFile(copyInput.current)}
            onTrash={() => setEditor({ type: "trash" })}
          />
        )}
      </main>
      <AtlasNavigation
        tab={tab}
        disabled={!trip || loading}
        onTab={navigate}
        onMore={() => setEditor({ type: "more" })}
        moreOpen={editor?.type === "more"}
      />
      <div role="status" aria-live="polite">
        {toast ? (
          <div className="toast">
            <Check size={18} aria-hidden="true" />
            <span>{toast}</span>
            <button
              className="icon-button"
              onClick={() => setToast("")}
              aria-label="Закрыть уведомление"
            >
              <X size={16} />
            </button>
          </div>
        ) : null}
      </div>
      {roomsOpen && account.session ? (
        <Dialog
          title="Комнаты и приглашения"
          onClose={() => setRoomsOpen(false)}
          wide
        >
          <RoomsHub
            key={account.session.user.id}
            userId={account.session.user.id}
            trip={trip}
            open
            onToggle={(open) => setRoomsOpen(open)}
            onSaveCopy={saveRoomCopy}
          />
        </Dialog>
      ) : null}
      {peopleOpen ? (
        <Dialog title="Все участники" onClose={() => setPeopleOpen(false)} wide>
          <PeopleDirectoryView
            onOpenTrip={(tripId) => {
              if (!trips.some((item) => item.id === tripId)) return;
              setPeopleOpen(false);
              activate(tripId);
              navigate("plan");
            }}
          />
        </Dialog>
      ) : null}
      {citiesOpen ? (
        <Dialog title="Города" onClose={() => setCitiesOpen(false)} wide>
          <CitiesView
            onOpenTrip={(tripId) => {
              if (!trips.some((item) => item.id === tripId)) return;
              setCitiesOpen(false);
              activate(tripId);
              navigate("plan");
            }}
          />
        </Dialog>
      ) : null}
      {groupOpen ? (
        <Dialog title="Обзор группы" onClose={() => setGroupOpen(false)} wide>
          <GroupOverviewView
            initialTripId={trip?.id}
            onOpenTrip={(tripId) => {
              if (!trips.some((item) => item.id === tripId)) return;
              setGroupOpen(false);
              activate(tripId);
              navigate("plan");
            }}
          />
        </Dialog>
      ) : null}
      {editor?.type === "account" ? (
        <AccountMenu
          account={account}
          busy={busy}
          onClose={() => setEditor(null)}
          onRooms={openRooms}
          onAbout={() => setEditor({ type: "about" })}
        />
      ) : null}
      {editor?.type === "more" ? (
        <MoreMenu
          trip={trip}
          documentsCount={documentsLoading ? null : documents.length}
          onlyMine={self.onlyMine}
          busy={busy}
          offlineReady={offlineReady}
          backupText={backup?.text || undefined}
          syncText={syncStatusText(sync)}
          backupNeeded={Boolean(
            backup && backup.level !== "fresh" && backup.level !== "empty",
          )}
          onClose={() => setEditor(null)}
          onNavigate={navigate}
          onAddEvent={() => setEditor({ type: "event" })}
          onTripSettings={() => trip && setEditor({ type: "trip", item: trip })}
          onNewTrip={() => setEditor({ type: "trip" })}
          onRooms={openRooms}
          onPeople={() => {
            setEditor(null);
            setPeopleOpen(true);
          }}
          onCities={() => {
            setEditor(null);
            setCitiesOpen(true);
          }}
          onGroup={() => {
            setEditor(null);
            setGroupOpen(true);
          }}
          onSaveCopy={() => setEditor({ type: "save-copy" })}
          onExportCalendar={() => {
            setEditor(null);
            downloadCalendar();
          }}
          onOpenCopy={() => pickFile(copyInput.current)}
          onTrash={() => setEditor({ type: "trash" })}
          onAbout={() => setEditor({ type: "about" })}
        />
      ) : null}
      {editor?.type === "trip" ? (
        <TripEditor
          item={
            editor.item
              ? trips.find((item) => item.id === editor.item?.id)
              : undefined
          }
          onClose={() => setEditor(null)}
          onDelete={
            editor.item ? () => setEditor({ type: "delete" }) : undefined
          }
          onSave={async (next) => {
            await commit(next);
            selectTrip(next);
          }}
        />
      ) : editor?.type === "event" && trip ? (
        <EventEditor
          trip={trip}
          date={selectedDate}
          item={editor.item}
          initialKind={editor.kind}
          onSave={(item) => saveEvent(item, editor.documentId)}
          onDelete={deleteEvent}
          onClose={() => setEditor(null)}
        />
      ) : editor?.type === "members" && trip ? (
        <MembersEditor
          trip={trip}
          onSave={async (next) => {
            await commit(next);
          }}
          onClose={() => setEditor(null)}
        />
      ) : editor?.type === "delete" && trip ? (
        <DeleteTripDialog
          trip={trip}
          busy={busy}
          onClose={() => setEditor(null)}
          onConfirm={() => void deleteTrip()}
        />
      ) : editor?.type === "trash" ? (
        <TrashDialog
          busy={busy}
          onRestore={restoreTrip}
          onClose={() => setEditor(null)}
        />
      ) : editor?.type === "about" ? (
        <AboutDialog
          offlineReady={offlineReady}
          syncText={syncStatusText(sync)}
          onClose={() => setEditor(null)}
        />
      ) : editor?.type === "save-copy" && trip ? (
        <SaveCopyDialog
          busy={busy}
          onClose={() => setEditor(null)}
          onFullCopy={() => {
            setEditor(null);
            void downloadBackup();
          }}
          onPlanOnly={() => {
            setEditor(null);
            download();
          }}
        />
      ) : null}
    </div>
  );
}
