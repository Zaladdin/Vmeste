"use client";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  MapPin,
  Paperclip,
  PencilLine,
  Users,
} from "lucide-react";
import {
  eventLength,
  eventNotes,
  eventStatus,
  isTravel,
  noteParts,
} from "@/lib/event-facts";
import { formatMoney } from "@/lib/expenses";
import { cityKey, routeOfTitle } from "@/lib/itinerary";
import {
  eventKinds,
  formatDate,
  linkedEventIds,
  mapLink,
  type StoredDocument,
  type Trip,
  type TripEvent,
} from "@/lib/model";
import { zoneCity } from "@/lib/time-zones";
import { initials } from "./atlas-chrome";
import { Dialog, FormError } from "./dialog";
import { FileButton } from "./file-button";
import { kindIcons } from "./timeline";
import "./event-details.css";

const TICK_MS = 30_000;
const TIME_LABELS: Record<TripEvent["kind"], [start: string, end: string]> = {
  flight: ["Вылет", "Прилёт"],
  transport: ["Отправление", "Прибытие"],
  stay: ["Заезд", "Выезд"],
  activity: ["Начало", "Окончание"],
};

function Moment({
  label,
  local,
  zone,
  city,
}: {
  label: string;
  /** YYYY-MM-DDTHH:MM */
  local: string;
  zone: string;
  /** From the route; the zone's city is shown only when it differs. */
  city?: string;
}) {
  const [date, time] = local.split("T");
  const clock = zoneCity(zone);
  return (
    <div className="event-moment">
      <dt>{label}</dt>
      <dd>
        <time dateTime={local}>{time}</time>
        {city ? <strong>{city}</strong> : null}
        <span>
          {formatDate(date, {
            weekday: "short",
            day: "numeric",
            month: "long",
          })}
        </span>
        {!city || cityKey(clock) !== cityKey(city) ? (
          <small>время: {clock}</small>
        ) : null}
      </dd>
    </div>
  );
}

/** One event to read: everything needed on the way, editing one tap away. */
export function EventDetails({
  trip,
  event,
  documents,
  onOpenDocument,
  onManageFiles,
  onAttach,
  onEdit,
  onClose,
}: {
  trip: Trip;
  event: TripEvent;
  documents: StoredDocument[];
  onOpenDocument: (documentId: string) => Promise<void>;
  /** Delete, download or recognise the files of this event. */
  onManageFiles: () => void;
  onAttach: (files: File[]) => Promise<void>;
  onEdit: () => void;
  onClose: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attached, setAttached] = useState(false);
  /** Messages stay in this dialog: the page under it cannot be seen. */
  const explain = (failure: unknown) =>
    setError(
      failure instanceof Error
        ? failure.message
        : "Не получилось. Попробуйте ещё раз.",
    );
  async function attach(files: File[]) {
    setBusy(true);
    setError("");
    setAttached(false);
    try {
      await onAttach(files);
      setAttached(true);
    } catch (failure) {
      explain(failure);
    } finally {
      setBusy(false);
    }
  }
  function open(documentId: string) {
    setError("");
    onOpenDocument(documentId).catch(explain);
  }

  const Icon = kindIcons[event.kind];
  const route = isTravel(event.kind) ? routeOfTitle(event.title) : null;
  const [startLabel, endLabel] = TIME_LABELS[event.kind];
  const status = eventStatus(event, now);
  const length = eventLength(event);
  const notes = eventNotes(event);
  const files = documents.filter((document) =>
    linkedEventIds(document).includes(event.id),
  );
  const people = trip.members.filter((person) =>
    event.memberIds.includes(person.id),
  );

  return (
    <Dialog title={event.title} onClose={onClose}>
      <div className="event-details-view">
        <p className="event-kind">
          <Icon size={18} aria-hidden="true" />
          {[eventKinds[event.kind], status].filter(Boolean).join(" · ")}
        </p>
        <div className="event-when">
          <dl>
            <Moment
              label={startLabel}
              local={`${event.date}T${event.time}`}
              zone={event.timeZone}
              city={route?.from}
            />
            {event.endLocal ? (
              <>
                <ArrowRight size={18} aria-hidden="true" />
                <Moment
                  label={endLabel}
                  local={event.endLocal}
                  zone={event.endTimeZone ?? event.timeZone}
                  city={route?.to}
                />
              </>
            ) : null}
          </dl>
          {length ? <p>{length}</p> : null}
        </div>
        {event.location ? (
          <a
            className="event-address"
            href={mapLink(event.location)}
            target="_blank"
            rel="noreferrer"
          >
            <MapPin size={20} aria-hidden="true" />
            <span>
              {event.location}
              <small>
                {event.kind === "flight"
                  ? "Аэропорт вылета · открыть в картах"
                  : "Открыть в картах"}
              </small>
            </span>
            <ArrowUpRight size={18} aria-hidden="true" />
          </a>
        ) : null}
        <section>
          <h3>Файлы</h3>
          {files.length ? (
            <ul className="event-files-list">
              {files.map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() => open(file.id)}
                    aria-label={`Открыть ${file.name}`}
                  >
                    <FileText size={20} aria-hidden="true" />
                    <span>{file.name}</span>
                    <ArrowUpRight size={18} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <FileButton
            className="button secondary"
            disabled={busy}
            onFiles={(picked) => void attach(picked)}
          >
            <Paperclip size={17} aria-hidden="true" />
            {busy
              ? "Сохраняем…"
              : files.length
                ? "Прикрепить ещё"
                : "Прикрепить билет или бронь"}
          </FileButton>
          {files.length ? (
            <button
              type="button"
              className="text-button"
              onClick={onManageFiles}
            >
              Скачать или удалить файлы
            </button>
          ) : null}
          <p className="sr-only" role="status">
            {attached ? "Файл прикреплён." : ""}
          </p>
          <FormError message={error} />
        </section>
        <section>
          <h3>Участники</h3>
          {people.length ? (
            <ul className="event-people">
              {people.map((person) => (
                <li key={person.id}>
                  <span className="person-initials" aria-hidden="true">
                    {initials(person.name)}
                  </span>
                  {person.name}
                </li>
              ))}
            </ul>
          ) : (
            <p className="event-for-all">
              <Users size={18} aria-hidden="true" /> Для всех
            </p>
          )}
        </section>
        {event.price ? (
          <section>
            <h3>Цена</h3>
            <p className="event-price">
              {formatMoney(event.price.amount, event.price.currency)}
            </p>
          </section>
        ) : null}
        {notes ? (
          <section>
            <h3>Заметки</h3>
            <p className="event-notes">
              {noteParts(notes).map((part, index) =>
                part.href ? (
                  <a
                    key={index}
                    href={part.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {part.text}
                  </a>
                ) : (
                  <span key={index}>{part.text}</span>
                ),
              )}
            </p>
          </section>
        ) : null}
        <div className="event-details-actions">
          <button type="button" className="button primary" onClick={onEdit}>
            <PencilLine size={17} aria-hidden="true" />
            Изменить
          </button>
        </div>
      </div>
    </Dialog>
  );
}
