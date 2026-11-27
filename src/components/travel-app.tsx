"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Luggage,
  FileText,
  Plus,
  Laptop,
  Users,
  Download,
  Upload,
  Trash2,
  Check,
  X,
  CircleHelp,
  MapPin,
  Settings,
  CalendarPlus,
  Wallet,
} from "lucide-react";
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
import { Timeline, Places } from "./timeline";
import { Documents } from "./documents";
import { useCloudRecognition } from "./use-cloud-recognition";
import { Tickets, Accommodation, People } from "./trip-sections";
import { publicPath } from "@/lib/deployment";
import { createBackup, restoreBackup } from "@/lib/backup";
import { AppAccess } from "./app-access";
import { CloudAccount, useCloudAccount } from "./cloud-account";
import { RoomsHub } from "./rooms";
import { ThemeSwitch } from "./theme-switch";
import { TodayCard } from "./today-card";
import { MineFilter } from "./mine-filter";
import { Expenses } from "./expenses";
import { onlyMyEvents, selfMember, type SelfChoice } from "@/lib/my-events";
import { openDocument } from "@/lib/open-document";
import { tripCalendar } from "@/lib/ics";
import type { TripRoom } from "@/lib/room-client";
import { AtlasMap } from "./atlas-map";
import {
  AtlasHeader,
  AtlasNavigation,
  AtlasTravelers,
  AtlasDaySelect,
  type AtlasTab,
} from "./atlas-chrome";
import { atlasDate, initialAtlasDay } from "@/lib/atlas-day";

type Tab = AtlasTab;
type Editor =
  | { type: "trip"; item?: Trip }
  | { type: "event"; item?: TripEvent; kind?: TripEvent["kind"] }
  | { type: "members" }
  | { type: "delete" }
  | { type: "about" }
  | { type: "account" }
  | { type: "more" }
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
    listDocuments,
    removeEvent,
    getRoomCopy,
    setRoomCopy,
    getSelfChoice,
    setSelfChoice,
  } = storage;
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeId, setActiveId] = useState("");
  const [tab, setTab] = useState<Tab>("plan");
  const [date, setDate] = useState("");
  const [editor, setEditor] = useState<Editor>(null);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [selfChoice, setSelfChoiceState] = useState<SelfChoice>({
    onlyMine: false,
  });
  const [docEvent, setDocEvent] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const mutation = useRef(false);
  const activeIdRef = useRef("");
  const recognitionCount = useRef(0);
  const documentOperation = useRef(false);
  function activate(id: string) {
    activeIdRef.current = id;
    setActiveId(id);
  }
  const trip = trips.find((t) => t.id === activeId);
  const me = trip ? selfMember(trip, selfChoice.memberId) : undefined;
  const onlyMine = selfChoice.onlyMine && Boolean(me);
  // Same object between renders, so the map does not redraw its markers.
  const viewTrip = useMemo(
    () => (trip && onlyMine && me ? onlyMyEvents(trip, me) : trip),
    [trip, onlyMine, me],
  );
  function updateSelf(next: SelfChoice) {
    setSelfChoiceState(next);
    if (activeId)
      void setSelfChoice(activeId, next).catch(() => {
        /* Kept for this session only. */
      });
  }
  const mineFilter = trip ? (
    <MineFilter
      trip={trip}
      memberId={me}
      active={onlyMine}
      onToggle={(active) => updateSelf({ memberId: me, onlyMine: active })}
      onPick={(memberId) => updateSelf({ memberId, onlyMine: true })}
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
    let cancelled = false;
    setSelfChoiceState({ onlyMine: false });
    if (activeId)
      getSelfChoice(activeId)
        .then((choice) => {
          if (!cancelled) setSelfChoiceState(choice);
        })
        .catch(() => {
          /* The filter simply starts off. */
        });
    return () => {
      cancelled = true;
    };
  }, [activeId]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator)
    )
      return;
    let cancelled = false;
    // Offline is advertised only after the worker confirms the app shell was cached.
    const message = (event: MessageEvent) => {
      if (!cancelled && event.data?.type === "OFFLINE_READY")
        setOfflineReady(true);
    };
    navigator.serviceWorker.addEventListener("message", message);
    navigator.serviceWorker
      .register(publicPath("/sw.js"), { scope: publicPath("/") })
      .then(async (registration) => {
        const worker =
          registration.installing ??
          registration.waiting ??
          registration.active;
        if (!worker) return;
        if (worker.state !== "activated") {
          await new Promise<void>((resolve, reject) => {
            const changed = () => {
              if (
                worker.state === "activated" ||
                worker.state === "redundant"
              ) {
                worker.removeEventListener("statechange", changed);
                if (worker.state === "activated") resolve();
                else reject(new Error("Service worker did not activate"));
              }
            };
            worker.addEventListener("statechange", changed);
            changed();
          });
        }
        if (cancelled) return;
        const urls = performance
          .getEntriesByType("resource")
          .map((r) => r.name)
          .filter((url) =>
            url.startsWith(location.origin + publicPath("/_next/static/")),
          );
        worker.postMessage({ type: "CACHE_SHELL", urls });
      })
      .catch(() => {
        /* Local plan remains available; no offline-ready claim on failure. */
      });
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("message", message);
    };
  }, []);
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
  async function saveEvent(item: TripEvent) {
    if (!trip) return;
    await commit({
      ...trip,
      events: [...trip.events.filter((e) => e.id !== item.id), item],
    });
    setDate(item.date);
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
      const url = URL.createObjectURL(
        new Blob([exportTrip(trip)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `vmeste-${trip.startDate}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast("План экспортирован. Прикреплённые файлы в экспорт не входят.");
    } catch (e) {
      setError(errorText(e));
    }
  }
  /** Calendar file for the events on screen (respects "only mine"). */
  function downloadCalendar() {
    const plan = viewTrip ?? trip;
    if (!plan) return;
    try {
      if (!plan.events.length) throw new Error("В плане пока нет событий.");
      const url = URL.createObjectURL(
        new Blob([tripCalendar(plan)], { type: "text/calendar;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `vmeste-${plan.startDate}.ics`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast(
        `Файл календаря готов: ${plan.events.length} событий с напоминаниями. Откройте его, чтобы добавить в календарь.`,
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
    } catch (e) {
      setError(errorText(e));
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  }
  async function downloadBackup() {
    if (!trip || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    try {
      const blob = await createBackup(trip.id, storage);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `vmeste-backup-${trip.startDate}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast("Резервная копия с оригиналами документов сохранена.");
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
      const restored = await restoreBackup(file, storage);
      setTrips((current) => sortTrips([...current, restored]));
      selectTrip(restored);
      setToast("Поездка и документы восстановлены отдельной копией.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      mutation.current = false;
      setBusy(false);
      if (backupInput.current) backupInput.current.value = "";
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
      setToast("Поездка и её документы удалены с устройства");
    } catch (e) {
      setError(errorText(e));
    }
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
  const today = trip ? atlasDate(trip.timeZone) : "";

  return (
    <div
      className={`atlas-shell ${tab === "plan" && trip ? "atlas-map-mode" : "atlas-list-mode"}`}
    >
      <a href="#main-content" className="skip-link">
        К плану поездки
      </a>
      {trip ? (
        <div
          className="atlas-map-surface"
          aria-hidden={tab !== "plan" || panelExpanded}
          inert={tab !== "plan" || panelExpanded}
        >
          <AtlasMap
            key={trip.id}
            trip={viewTrip ?? trip}
            date={selectedDate}
            onSelectEvent={(eventId) => {
              const item = trip.events.find((event) => event.id === eventId);
              if (item) setEditor({ type: "event", item });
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
      {trip && tab === "plan" ? (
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
          ref={importInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => void uploadPlan(event.target.files?.[0])}
        />
        <input
          ref={backupInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => void uploadBackup(event.target.files?.[0])}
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
        ) : trip ? (
          <section
            className="atlas-sheet"
            aria-label={
              tab === "plan" ? "Маршрут поездки" : "Содержимое поездки"
            }
          >
            {tab === "plan" ? (
              <>
                <button
                  className="atlas-sheet-handle"
                  aria-label={
                    panelExpanded ? "Свернуть план" : "Развернуть план"
                  }
                  aria-expanded={panelExpanded}
                  onClick={() => setPanelExpanded((current) => !current)}
                >
                  <span />
                </button>
                <TodayCard
                  trip={viewTrip ?? trip}
                  documents={documents}
                  onEvent={(item) => setEditor({ type: "event", item })}
                  onOpenDocument={(documentId) =>
                    void openDocument(
                      () => storage.getDocument(documentId),
                      "view",
                    ).catch((e) => setError(errorText(e)))
                  }
                />
                <div className="atlas-sheet-heading">
                  <h1>
                    {selectedDate === today
                      ? "Маршрут сегодня"
                      : "Маршрут на день"}
                  </h1>
                  <AtlasDaySelect
                    days={days}
                    date={selectedDate}
                    onChange={setDate}
                  />
                </div>
                <nav
                  className="atlas-segments"
                  aria-label="Бронирования поездки"
                >
                  {(
                    [
                      { id: "plan", label: "План" },
                      { id: "tickets", label: "Билеты" },
                      { id: "stays", label: "Жильё" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      aria-current={tab === item.id ? "page" : undefined}
                      className={tab === item.id ? "active" : ""}
                      onClick={() => navigate(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </nav>
                {mineFilter}
                <Timeline
                  compact
                  trip={viewTrip ?? trip}
                  date={selectedDate}
                  documents={documents}
                  onEdit={(item) => setEditor({ type: "event", item })}
                  onAdd={() => setEditor({ type: "event" })}
                  onDocuments={showDocuments}
                />
              </>
            ) : tab === "tickets" ? (
              <>
                {mineFilter}
                <Tickets
                  trip={viewTrip ?? trip}
                  documents={documents}
                  onEdit={(item) => setEditor({ type: "event", item })}
                  onAdd={() => setEditor({ type: "event", kind: "flight" })}
                  onDocuments={showDocuments}
                />
              </>
            ) : tab === "stays" ? (
              <>
                {mineFilter}
                <Accommodation
                  trip={viewTrip ?? trip}
                  documents={documents}
                  onEdit={(item) => setEditor({ type: "event", item })}
                  onAdd={() => setEditor({ type: "event", kind: "stay" })}
                  onDocuments={showDocuments}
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
                onEditMembers={() => setEditor({ type: "members" })}
                onOpenRooms={openRooms}
                onEvent={(item) => setEditor({ type: "event", item })}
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
                me={me}
                onSave={async (expenses) => {
                  await commit({ ...trip, expenses });
                }}
                onEditMembers={() => setEditor({ type: "members" })}
              />
            ) : (
              <Places
                trip={trip}
                onEdit={(item) => setEditor({ type: "event", item })}
                onAdd={() => setEditor({ type: "event" })}
              />
            )}
          </section>
        ) : (
          <div className="empty-trips">
            <span className="event-icon">
              <MapPin size={35} />
            </span>
            <h1>
              {error ? "Не удалось открыть поездки" : "Ваша следующая история"}
            </h1>
            <p>
              {error
                ? "Разрешите сайту хранить данные в браузере и попробуйте перезагрузить страницу."
                : "Создайте поездку, добавьте билеты и соберите всё, что пригодится в пути."}
            </p>
            <button
              className="button primary"
              onClick={() => setEditor({ type: "trip" })}
            >
              <Plus size={19} />
              Создать поездку
            </button>
            <button
              className="text-button"
              onClick={() => {
                setEditor(null);
                importInput.current?.click();
              }}
            >
              <Upload size={16} />
              Импортировать сохранённый план
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setEditor(null);
                backupInput.current?.click();
              }}
            >
              <Upload size={16} />
              Восстановить копию с документами
            </button>
          </div>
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
      {editor?.type === "account" ? (
        <Dialog title="Ваш аккаунт" onClose={() => setEditor(null)}>
          <CloudAccount account={account} disabled={busy} compact />
          <ThemeSwitch />
          <div className="atlas-menu-list">
            <button onClick={openRooms}>
              <Users size={20} />
              Комнаты и приглашения
            </button>
            <button onClick={() => setEditor({ type: "about" })}>
              <CircleHelp size={20} />
              Как это работает
            </button>
          </div>
        </Dialog>
      ) : null}
      {editor?.type === "more" ? (
        <Dialog
          title={trip?.title ?? "Ваши поездки"}
          onClose={() => setEditor(null)}
        >
          <div className="atlas-menu-list">
            {trip ? (
              <>
                <button onClick={() => navigate("documents")}>
                  <FileText size={20} />
                  Документы
                  <span className="atlas-menu-count">
                    {documentsLoading ? "…" : documents.length}
                  </span>
                </button>
                <button onClick={() => navigate("places")}>
                  <MapPin size={20} />
                  Места и адреса
                </button>
                <button onClick={() => navigate("expenses")}>
                  <Wallet size={20} />
                  Расходы
                  {trip.expenses?.length ? (
                    <span className="atlas-menu-count">
                      {trip.expenses.length}
                    </span>
                  ) : null}
                </button>
                <button onClick={() => setEditor({ type: "event" })}>
                  <Plus size={20} />
                  Добавить событие
                </button>
                <button onClick={() => setEditor({ type: "trip", item: trip })}>
                  <Settings size={20} />
                  Настройки поездки
                </button>
              </>
            ) : null}
            <button onClick={openRooms}>
              <Users size={20} />
              Комнаты и приглашения
            </button>
            <button onClick={() => setEditor({ type: "trip" })}>
              <Luggage size={20} />
              Новая поездка
            </button>
            {trip ? (
              <>
                <button
                  onClick={() => {
                    setEditor(null);
                    download();
                  }}
                >
                  <Download size={20} />
                  Экспорт плана без файлов
                </button>
                <button
                  onClick={() => {
                    setEditor(null);
                    downloadCalendar();
                  }}
                >
                  <CalendarPlus size={20} />
                  {onlyMine
                    ? "Мои события в календарь"
                    : "Добавить в календарь"}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setEditor(null);
                    void downloadBackup();
                  }}
                >
                  <Download size={20} />
                  Резервная копия с документами
                </button>
              </>
            ) : null}
            <button
              onClick={() => {
                setEditor(null);
                importInput.current?.click();
              }}
            >
              <Upload size={20} />
              Импорт плана JSON
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setEditor(null);
                backupInput.current?.click();
              }}
            >
              <Upload size={20} />
              Восстановить копию с документами
            </button>
            <button onClick={() => setEditor({ type: "about" })}>
              <CircleHelp size={20} />
              Как это работает
            </button>
            {trip ? (
              <button
                className="danger-text"
                onClick={() => setEditor({ type: "delete" })}
              >
                <Trash2 size={20} />
                Удалить поездку
              </button>
            ) : null}
          </div>
          <p className="atlas-storage-note">
            <Laptop size={16} />
            План и оригиналы документов хранятся в этом браузере.{" "}
            {offlineReady
              ? "Оболочка приложения сохранена. Для проверки входа и карты нужен интернет."
              : "Сохраните резервную копию перед сменой устройства."}
          </p>
        </Dialog>
      ) : null}
      {editor?.type === "trip" ? (
        <TripEditor
          item={
            editor.item
              ? trips.find((item) => item.id === editor.item?.id)
              : undefined
          }
          onClose={() => setEditor(null)}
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
          onSave={saveEvent}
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
        <Dialog title="Удалить поездку?" onClose={() => setEditor(null)}>
          <p className="muted">
            «{trip.title}», все события и прикреплённые файлы будут удалены из
            этого браузера. Это действие нельзя отменить.
          </p>
          <div className="form-actions">
            <button
              className="button secondary"
              onClick={() => setEditor(null)}
              disabled={busy}
            >
              Оставить
            </button>
            <button
              className="button danger"
              onClick={() => void deleteTrip()}
              disabled={busy}
            >
              {busy ? "Удаляем…" : "Удалить поездку"}
            </button>
          </div>
        </Dialog>
      ) : editor?.type === "about" ? (
        <Dialog title="Ваш план под рукой" onClose={() => setEditor(null)}>
          <div className="about-copy">
            <p>
              Это первая локальная версия Вместе. Создавайте поездки, добавляйте
              события, адреса и файлы билетов.
            </p>
            <p>
              Данные хранятся только в этом браузере. Очистка данных сайта
              удалит их. Сохраните резервную копию с документами через меню
              поездки. Обычный JSON-экспорт содержит только план. Копия содержит
              личные документы: храните её в надёжном месте.
            </p>
            <p>
              Участников можно пригласить в комнату с общим планом. Личные
              поездки автоматически между устройствами пока не синхронизируются.
              Билеты и бронь отеля распознаются при загрузке. Основной способ —
              через локальный Codex CLI с твоим аккаунтом и его лимитами. Для
              этого нужен интернет; результат сохраняется здесь.
            </p>
            <p>
              {offlineReady
                ? "Оболочка приложения сохранена на этом устройстве. Для новой проверки входа и загрузки карты нужен интернет."
                : "Для первого открытия нужен интернет или доступ к локальному серверу. В режиме разработки офлайн-запуск не включён."}
            </p>
          </div>
          <button className="button primary" onClick={() => setEditor(null)}>
            Понятно
          </button>
        </Dialog>
      ) : null}
    </div>
  );
}
