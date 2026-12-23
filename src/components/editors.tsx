"use client";
import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, Field, FormError } from "./dialog";
import { PriceFields } from "./price-fields";
import { ZoneSelect } from "./zone-select";
import { eventZones, routeZoneFix, zoneOfPlace } from "@/lib/city-zones";
import { isTravel } from "@/lib/event-facts";
import { priceFromForm, usualCurrency } from "@/lib/trip-costs";
import { zoneCity } from "@/lib/time-zones";
import {
  deviceTimeZone,
  eventKinds,
  parseTrip,
  type Trip,
  type TripEvent,
} from "@/lib/model";

/** Labels, hints and default times that fit each kind of event. */
const KIND_FORM = {
  flight: {
    title: "Маршрут",
    titleHint: "Баку → Рим",
    start: "Вылет",
    startTime: "",
    end: "Прилёт",
    location: "Аэропорт вылета",
    locationHint: "Аэропорт Гейдар Алиев",
    notes: "Номер рейса, бронь, багаж…",
  },
  stay: {
    title: "Отель или жильё",
    titleHint: "Hotel Artemide",
    start: "Заезд",
    startTime: "14:00",
    end: "Выезд",
    location: "Адрес",
    locationHint: "Via Nazionale 22, Roma",
    notes: "Номер брони, как попасть внутрь…",
  },
  transport: {
    title: "Маршрут",
    titleHint: "Рим → Флоренция",
    start: "Отправление",
    startTime: "",
    end: "Прибытие",
    location: "Откуда отправление",
    locationHint: "Вокзал Термини",
    notes: "Номер поезда, вагон и место…",
  },
  activity: {
    title: "Название",
    titleHint: "Колизей, ужин, прогулка",
    start: "Начало",
    startTime: "10:00",
    end: "Окончание",
    location: "Место или адрес",
    locationHint: "Piazza del Colosseo",
    notes: "Билеты, идеи, что взять с собой…",
  },
} satisfies Record<
  TripEvent["kind"],
  {
    title: string;
    titleHint: string;
    start: string;
    startTime: string;
    end: string;
    location: string;
    locationHint: string;
    notes: string;
  }
>;

/** The next calendar day, for a default check-out. */
function nextDay(day: string): string {
  const next = new Date(`${day}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

const messageOf = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Не удалось сохранить. Попробуйте ещё раз.";

export function TripEditor({
  item,
  onSave,
  onDelete,
  onClose,
}: {
  item?: Trip;
  onSave: (trip: Trip) => Promise<void>;
  /** Only for an existing trip: asks to confirm, then deletes it. */
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [startDate, setStartDate] = useState(item?.startDate ?? "");
  const [destination, setDestination] = useState(item?.destination ?? "");
  /** Null until chosen by hand: then the zone follows the destination. */
  const [pickedZone, setPickedZone] = useState(item?.timeZone ?? null);
  const tripZone = pickedZone ?? zoneOfPlace(destination) ?? deviceTimeZone();
  async function submit(submitEvent: FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    const form = new FormData(submitEvent.currentTarget);
    setBusy(true);
    setError("");
    try {
      await onSave(
        parseTrip({
          // Expenses and the link to a shared plan have no fields here.
          ...item,
          id: item?.id ?? crypto.randomUUID(),
          title: form.get("title"),
          destination: form.get("destination"),
          startDate: form.get("startDate"),
          endDate: form.get("endDate"),
          timeZone: form.get("timeZone"),
          members: item?.members ?? [{ id: crypto.randomUUID(), name: "Вы" }],
          events: item?.events ?? [],
        }),
      );
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={item ? "Настройки поездки" : "Новая поездка"}
      onClose={onClose}
      dirty={dirty}
    >
      <form onSubmit={submit} onInput={() => setDirty(true)} className="editor">
        <p className="muted">
          {item
            ? "Название, направление и даты вашего путешествия."
            : "С чего начинается ваше следующее путешествие?"}
        </p>
        <Field label="Название">
          <input
            name="title"
            defaultValue={item?.title}
            placeholder="Например, выходные в Риме"
            maxLength={160}
            required
            autoFocus
          />
        </Field>
        <Field label="Город или направление">
          <input
            name="destination"
            value={destination}
            onChange={(event) => setDestination(event.target.value)}
            placeholder="Рим, Италия"
            maxLength={160}
            required
          />
        </Field>
        <div className="form-grid">
          <Field label="Начало">
            <input
              type="date"
              name="startDate"
              defaultValue={item?.startDate}
              onChange={(event) => setStartDate(event.target.value)}
              required
            />
          </Field>
          <Field label="Окончание">
            <input
              type="date"
              name="endDate"
              defaultValue={item?.endDate}
              min={startDate || undefined}
              required
            />
          </Field>
        </div>
        <Field
          label="Часовой пояс поездки"
          hint="По нему считается время в плане. У события можно указать свой."
        >
          <ZoneSelect
            name="timeZone"
            value={tripZone}
            onChange={setPickedZone}
            inUse={[deviceTimeZone()]}
          />
        </Field>
        <FormError message={error} />
        <div className="form-actions">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Отмена
          </button>
          <button className="button primary" disabled={busy}>
            {busy
              ? item
                ? "Сохраняем…"
                : "Создаём…"
              : item
                ? "Сохранить поездку"
                : "Создать поездку"}
          </button>
        </div>
        {item && onDelete ? (
          <div className="form-danger">
            <button
              type="button"
              className="button danger-quiet"
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={17} aria-hidden="true" />
              Удалить поездку
            </button>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

export function EventEditor({
  trip,
  date,
  item,
  initialKind,
  onSave,
  onDelete,
  onClose,
}: {
  trip: Trip;
  date: string;
  item?: TripEvent;
  initialKind?: TripEvent["kind"];
  onSave: (event: TripEvent) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [kind, setKind] = useState<TripEvent["kind"]>(
    item?.kind ?? initialKind ?? "activity",
  );
  const form = KIND_FORM[kind];
  const day = item?.date ?? date;
  const zonesInUse = [
    trip.timeZone,
    item?.timeZone ?? "",
    item?.endTimeZone ?? "",
  ];
  const [title, setTitle] = useState(item?.title ?? "");
  const [eventDate, setEventDate] = useState(day);
  /** Null until typed or picked: then defaults follow the kind and route. */
  const [typedTime, setTypedTime] = useState(item?.time ?? null);
  const [typedEnd, setTypedEnd] = useState(item ? (item.endLocal ?? "") : null);
  const [pickedStart, setPickedStart] = useState(item?.timeZone ?? null);
  const [pickedEnd, setPickedEnd] = useState(item?.endTimeZone ?? null);
  const endValue =
    typedEnd ??
    (kind === "stay" && eventDate && nextDay(eventDate) <= trip.endDate
      ? `${nextDay(eventDate)}T12:00`
      : "");
  const travel = isTravel(kind);
  /** A stay's zone says nothing about a ticket: let the route decide. */
  function changeKind(next: TripEvent["kind"]) {
    if (isTravel(next) && !travel) {
      setPickedStart(null);
      setPickedEnd(null);
    }
    setKind(next);
  }
  const suggested = eventZones(kind, title, trip.timeZone);
  const zones = {
    start: pickedStart ?? suggested.start,
    end: pickedEnd ?? suggested.end,
  };
  const zoneFix = travel ? routeZoneFix(title, zones, eventDate) : null;
  const ownZones = zones.start !== trip.timeZone || zones.end !== trip.timeZone;
  const startZoneSelect = (
    <Field label={`${form.start}: часовой пояс`}>
      <ZoneSelect
        name="timeZone"
        value={zones.start}
        onChange={setPickedStart}
        inUse={zonesInUse}
        day={day}
      />
    </Field>
  );
  const endZoneSelect = (
    <Field label={`${form.end}: часовой пояс`}>
      <ZoneSelect
        name="endTimeZone"
        value={zones.end}
        onChange={setPickedEnd}
        inUse={zonesInUse}
        day={day}
        required={!!endValue}
      />
    </Field>
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    const endLocal = String(form.get("endLocal") || "");
    try {
      const price = priceFromForm(form);
      const data = {
        id: item?.id ?? crypto.randomUUID(),
        kind: form.get("kind"),
        title: form.get("title"),
        date: form.get("date"),
        time: form.get("time"),
        timeZone: form.get("timeZone"),
        location: form.get("location"),
        details: form.get("details"),
        memberIds: form.getAll("members"),
        ...(endLocal ? { endLocal, endTimeZone: form.get("endTimeZone") } : {}),
        ...(price ? { price } : {}),
      };
      const validated = parseTrip({
        ...trip,
        events: [...trip.events.filter((e) => e.id !== data.id), data],
      });
      await onSave(validated.events[validated.events.length - 1]);
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await onDelete(item!.id);
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        item
          ? "Изменить событие"
          : `Добавить: ${eventKinds[kind].toLocaleLowerCase("ru")}`
      }
      onClose={onClose}
      wide
      dirty={dirty}
    >
      <form onSubmit={submit} onInput={() => setDirty(true)} className="editor">
        <div className="form-grid">
          <Field label="Тип события">
            <select
              name="kind"
              value={kind}
              onChange={(event) =>
                changeKind(event.target.value as TripEvent["kind"])
              }
            >
              {Object.entries(eventKinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={form.title}>
            <input
              name="title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={form.titleHint}
              maxLength={160}
              required
              autoFocus
            />
          </Field>
        </div>
        <div className="form-grid">
          <Field label={`${form.start}: дата`}>
            <input
              type="date"
              name="date"
              min={trip.startDate}
              max={trip.endDate}
              value={eventDate}
              onChange={(event) => setEventDate(event.target.value)}
              required
            />
          </Field>
          <Field label={`${form.start}: время`}>
            <input
              type="time"
              name="time"
              value={typedTime ?? form.startTime}
              onChange={(event) => setTypedTime(event.target.value)}
              required
            />
          </Field>
        </div>
        {travel ? startZoneSelect : null}
        <Field
          label={form.end}
          hint={
            kind === "stay"
              ? "Дата и время выезда."
              : travel
                ? "Необязательно. Местное время, как в билете."
                : "Необязательно. Местное время."
          }
        >
          <input
            type="datetime-local"
            name="endLocal"
            value={endValue}
            onChange={(event) => setTypedEnd(event.target.value)}
          />
        </Field>
        {travel ? endZoneSelect : null}
        {zoneFix ? (
          <div className="zone-fix" role="status">
            <p>
              В билете время местное: {form.start.toLowerCase()} —{" "}
              {zoneCity(zoneFix.start) || "выберите сами"},{" "}
              {form.end.toLowerCase()} —{" "}
              {zoneCity(zoneFix.end) || "выберите сами"}.
            </p>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setPickedStart(zoneFix.start || null);
                setPickedEnd(zoneFix.end || null);
                setDirty(true);
              }}
            >
              Поставить эти пояса
            </button>
          </div>
        ) : null}
        <Field label={form.location}>
          <input
            name="location"
            defaultValue={item?.location}
            placeholder={form.locationHint}
            maxLength={300}
          />
        </Field>
        <PriceFields
          kind={kind}
          price={item?.price}
          currency={usualCurrency(trip)}
        />
        <Field label="Заметки">
          <textarea
            name="details"
            defaultValue={item?.details}
            placeholder={form.notes}
            rows={3}
            maxLength={2000}
          />
        </Field>
        {travel ? null : (
          <details className="form-more" open={ownZones}>
            <summary>Часовой пояс: {zoneCity(zones.start)}</summary>
            <div className="form-grid">
              {startZoneSelect}
              {endZoneSelect}
            </div>
          </details>
        )}
        {trip.members.length ? (
          <fieldset className="member-checks">
            <legend>Кто участвует</legend>
            {trip.members.length > 1 ? (
              <button
                type="button"
                className="text-button member-check-all"
                onClick={(event) => {
                  const boxes = [
                    ...(event.currentTarget
                      .closest("fieldset")
                      ?.querySelectorAll<HTMLInputElement>(
                        'input[name="members"]',
                      ) ?? []),
                  ];
                  const select = boxes.some((box) => !box.checked);
                  for (const box of boxes) box.checked = select;
                  setDirty(true);
                }}
              >
                Все / никто
              </button>
            ) : null}
            {trip.members.map((m) => (
              <label key={m.id}>
                <input
                  type="checkbox"
                  name="members"
                  value={m.id}
                  defaultChecked={item?.memberIds.includes(m.id)}
                />
                {m.name}
              </label>
            ))}
            <small className="member-checks-hint">
              Если никого не отметить, событие общее для всех.
            </small>
          </fieldset>
        ) : null}
        <FormError message={error} />
        <div className="form-actions">
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={busy}
          >
            Отмена
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить событие"}
          </button>
        </div>
        {item && !confirm ? (
          <div className="form-danger">
            <button
              type="button"
              className="button danger-quiet"
              onClick={() => setConfirm(true)}
              disabled={busy}
            >
              <Trash2 size={16} aria-hidden="true" />
              Удалить событие
            </button>
          </div>
        ) : null}
        {confirm ? (
          <div className="confirm-inline" role="alert">
            <p>
              Удалить это событие? Прикреплённые документы останутся в поездке.
            </p>
            <button
              type="button"
              className="button danger"
              onClick={remove}
              disabled={busy}
            >
              Да, удалить
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setConfirm(false)}
              disabled={busy}
            >
              Оставить
            </button>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}

export function MembersEditor({
  trip,
  onSave,
  onClose,
}: {
  trip: Trip;
  onSave: (trip: Trip) => Promise<void>;
  onClose: () => void;
}) {
  const [members, setMembers] = useState(trip.members);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Adding someone saves the list at once, with any edits made so far. */
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || members.length >= 50) return;
    const next = [...members, { id: crypto.randomUUID(), name: name.trim() }];
    if (await persist(next)) {
      setMembers(next);
      setName("");
    }
  }
  const dirty =
    name.trim() !== "" ||
    JSON.stringify(members) !== JSON.stringify(trip.members);
  function rename(id: string, value: string) {
    setMembers((current) =>
      current.map((m) => (m.id === id ? { ...m, name: value } : m)),
    );
  }
  async function save() {
    if (await persist(members)) onClose();
  }
  /** Validates and stores the list; true when it was saved. */
  async function persist(members: Trip["members"]): Promise<boolean> {
    if (members.some((m) => !m.name.trim())) {
      setError("Укажите имя каждого участника или уберите пустую строку.");
      return false;
    }
    const kept = new Set(members.map((m) => m.id));
    const withCosts = trip.members.find(
      (m) =>
        !kept.has(m.id) &&
        trip.expenses?.some(
          (e) => e.paidBy === m.id || e.splitAmong.includes(m.id),
        ),
    );
    if (withCosts) {
      setError(
        `${withCosts.name} есть в расходах поездки. Сначала измените или удалите эти расходы.`,
      );
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const ids = new Set(members.map((m) => m.id));
      await onSave(
        parseTrip({
          ...trip,
          members: members.map((m) => ({ ...m, name: m.name.trim() })),
          events: trip.events.map((e) => ({
            ...e,
            memberIds: e.memberIds.filter((id) => ids.has(id)),
          })),
        }),
      );
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Участники поездки" onClose={onClose} dirty={dirty}>
      <p className="muted">
        Новый участник сохраняется сразу. Имя можно исправить прямо в списке —
        отметки в событиях сохранятся. Позвать людей в общий план можно ссылкой:
        «Ещё» → «Пригласить друзей».
      </p>
      <div className="member-list">
        {members.map((member, index) => (
          <div className="member-row" key={member.id}>
            <span className={`avatar avatar-${index % 3}`} aria-hidden="true">
              {(member.name.trim()[0] ?? "?").toUpperCase()}
            </span>
            <input
              className="member-name"
              aria-label={`Имя участника ${index + 1}`}
              value={member.name}
              maxLength={60}
              onChange={(e) => rename(member.id, e.target.value)}
            />
            <button
              className="icon-button"
              aria-label={`Убрать ${member.name || "участника"}`}
              onClick={() =>
                setMembers(members.filter((m) => m.id !== member.id))
              }
            >
              <Trash2 size={17} />
            </button>
          </div>
        ))}
      </div>
      <form className="member-add" onSubmit={add}>
        <input
          aria-label="Имя участника"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Имя участника"
          maxLength={60}
          required
        />
        <button
          className="button secondary"
          disabled={busy || members.length >= 50}
        >
          <Plus size={18} />
          Добавить
        </button>
      </form>
      <FormError message={error} />
      <div className="form-actions">
        <button className="button primary" onClick={save} disabled={busy}>
          {busy ? "Сохраняем…" : "Готово"}
        </button>
      </div>
    </Dialog>
  );
}
