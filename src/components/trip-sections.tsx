"use client";
import { useState } from "react";

import {
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  FileText,
  MapPin,
  Plane,
  Plus,
  TrainFront,
  Users,
} from "lucide-react";
import {
  formatDate,
  instantOf,
  linkedEventIds,
  mapLink,
  type StoredDocument,
  type Trip,
  type TripEvent,
} from "@/lib/model";
import { documentPeople, matchingPersonIds } from "@/lib/document-people";
import { routeOfTitle } from "@/lib/itinerary";
import { eventsForMember } from "@/lib/my-events";
import "./trip-sections.css";
import { PeopleDiscovery } from "./people-discovery";
import { MemberEventsDialog } from "./member-events-dialog";
import { PeopleDuplicates } from "./people-duplicates";
import { zoneCity } from "@/lib/time-zones";
import { countOf } from "@/lib/plural";
import { OpenEventDocuments } from "./event-documents";

type SectionProps = {
  trip: Trip;
  documents: StoredDocument[];
  onEdit: (event: TripEvent) => void;
  onAdd: () => void;
  onDocuments: (eventId?: string) => void;
  onOpenDocument: (documentId: string) => void;
};

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toLocaleUpperCase("ru");
}

function notes(event: TripEvent): string {
  return event.details
    .split(/\r?\n/u)
    .filter((line) => !/^\s*Участники\s*:/iu.test(line))
    .join("\n");
}

/** The zone's city, unless the ticket already names that city. */
function ZoneNote({ zone, city }: { zone?: string; city?: string }) {
  if (!zone) return null;
  const name = zoneCity(zone);
  if (city && name.toLocaleLowerCase("ru") === city.toLocaleLowerCase("ru"))
    return null;
  return <small>{name}</small>;
}

const SHOWN_EVENTS = 3;
const EVENT_WORDS = { one: "событие", few: "события", many: "событий" };

function PersonEvent({
  event,
  onEvent,
}: {
  event: TripEvent;
  onEvent: (event: TripEvent) => void;
}) {
  const Icon =
    event.kind === "stay"
      ? BedDouble
      : event.kind === "flight"
        ? Plane
        : MapPin;
  return (
    <button onClick={() => onEvent(event)}>
      <Icon size={17} />
      <span>{event.title}</span>
      <small>
        {formatDate(event.date, {
          day: "numeric",
          month: "short",
        })}
      </small>
    </button>
  );
}

function BookingNotes({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <details className="booking-more">
      <summary>Подробнее</summary>
      <p className="booking-notes">{text}</p>
    </details>
  );
}

function ordered(events: TripEvent[]): TripEvent[] {
  return [...events].sort(
    (a, b) =>
      instantOf(`${a.date}T${a.time}`, a.timeZone) -
      instantOf(`${b.date}T${b.time}`, b.timeZone),
  );
}

function SectionHeading({
  title,
  action,
  onAdd,
}: {
  title: string;
  action: string;
  onAdd?: () => void;
}) {
  return (
    <div className="travel-section-heading">
      <h2>{title}</h2>
      {onAdd ? (
        <button className="button secondary" onClick={onAdd}>
          <Plus size={19} />
          {action}
        </button>
      ) : null}
    </div>
  );
}

function PeopleStrip({
  trip,
  event,
  label,
}: {
  trip: Trip;
  event: TripEvent;
  label: string;
}) {
  const people = trip.members.filter((person) =>
    event.memberIds.includes(person.id),
  );
  return (
    <div className="booking-people">
      <span className="booking-people-label">{label}</span>
      {people.length ? (
        people.map((person) => (
          <span className="booking-person" key={person.id}>
            <span className="person-initials" aria-hidden="true">
              {initials(person.name)}
            </span>
            <span>{person.name}</span>
          </span>
        ))
      ) : (
        <span className="booking-people-empty">Не указаны</span>
      )}
    </div>
  );
}

function DocumentStub({
  event,
  documents,
  onDocuments,
  onOpenDocument,
}: Pick<SectionProps, "documents" | "onDocuments" | "onOpenDocument"> & {
  event: TripEvent;
}) {
  const linked = documents.filter((doc) =>
    linkedEventIds(doc).includes(event.id),
  );
  return (
    <div className="booking-document">
      <FileText size={32} strokeWidth={1.6} aria-hidden="true" />
      <span>{linked.length > 1 ? "Документы" : "Документ"}</span>
      {linked.length ? (
        <OpenEventDocuments
          documents={linked}
          label="Открыть"
          eventTitle={event.title}
          className="button secondary"
          onOpenDocument={onOpenDocument}
        />
      ) : (
        <button
          className="button secondary"
          onClick={() => onDocuments(event.id)}
          aria-label={`Прикрепить документ: ${event.title}`}
        >
          Прикрепить
        </button>
      )}
    </div>
  );
}

function EmptyBookings({
  kind,
  onAdd,
  onDocuments,
}: {
  kind: "tickets" | "stays";
  onAdd: () => void;
  onDocuments: () => void;
}) {
  const Icon = kind === "tickets" ? Plane : BedDouble;
  return (
    <div className="travel-empty">
      <span
        className={`travel-empty-icon ${kind === "stays" ? "hotel-tone" : ""}`}
      >
        <Icon size={30} strokeWidth={1.5} />
      </span>
      <h3>
        {kind === "tickets"
          ? "Все билеты — в одном месте"
          : "Здесь будут ваши отели"}
      </h3>
      <p>
        {kind === "tickets"
          ? "Добавьте перелёт или переезд вручную либо загрузите билет."
          : "Добавьте жильё вручную либо загрузите бронь."}
      </p>
      <div className="travel-empty-actions">
        <button className="button primary" onClick={onDocuments}>
          <FileText size={18} />
          Загрузить документ
        </button>
        <button className="button secondary" onClick={onAdd}>
          <Plus size={18} />
          Добавить вручную
        </button>
      </div>
    </div>
  );
}

export function Tickets({
  trip,
  documents,
  onEdit,
  onAdd,
  onDocuments,
  onOpenDocument,
}: SectionProps) {
  const events = ordered(
    trip.events.filter(
      (event) => event.kind === "flight" || event.kind === "transport",
    ),
  );
  return (
    <section className="travel-section" aria-label="Билеты поездки">
      <SectionHeading
        title="Билеты"
        action="Добавить билет"
        onAdd={events.length ? onAdd : undefined}
      />
      {events.length ? (
        <div className="booking-list">
          {events.map((event) => {
            const Icon = event.kind === "flight" ? Plane : TrainFront;
            const parsed = routeOfTitle(event.title);
            const route = parsed ? [parsed.from, parsed.to] : [];
            const hasRoute = !!parsed;
            return (
              <article className="booking-card ticket-card" key={event.id}>
                <div className="booking-main">
                  <header className="booking-heading">
                    <span className="booking-symbol">
                      <Icon size={26} strokeWidth={1.7} />
                    </span>
                    <div>
                      <button
                        className="booking-title"
                        onClick={() => onEdit(event)}
                      >
                        {event.title}
                      </button>
                    </div>
                  </header>
                  <div className="ticket-journey">
                    <div className="ticket-stop">
                      <time
                        className="ticket-clock"
                        aria-label={`Отправление: ${event.time}`}
                        dateTime={`${event.date}T${event.time}`}
                      >
                        {event.time}
                      </time>
                      {hasRoute ? <strong>{route[0]}</strong> : null}
                      <span>
                        {formatDate(event.date, {
                          day: "numeric",
                          month: "long",
                          year: "numeric",
                        })}
                      </span>
                      <ZoneNote
                        zone={event.timeZone}
                        city={hasRoute ? route[0] : undefined}
                      />
                    </div>
                    <div className="ticket-path" aria-hidden="true">
                      <span />
                      <Icon size={22} />
                      <span />
                      <ArrowRight size={17} />
                    </div>
                    <div className="ticket-stop ticket-stop-end">
                      {event.endLocal ? (
                        <>
                          <time
                            className="ticket-clock"
                            aria-label={`Прибытие: ${event.endLocal.slice(11)}`}
                            dateTime={event.endLocal}
                          >
                            {event.endLocal.slice(11)}
                          </time>
                          {hasRoute ? <strong>{route[1]}</strong> : null}
                          <span>
                            {formatDate(event.endLocal.slice(0, 10), {
                              day: "numeric",
                              month: "long",
                              year: "numeric",
                            })}
                          </span>
                          <ZoneNote
                            zone={event.endTimeZone}
                            city={hasRoute ? route[1] : undefined}
                          />
                        </>
                      ) : (
                        <span className="ticket-time-unknown">
                          Время не указано
                        </span>
                      )}
                    </div>
                  </div>
                  <BookingNotes text={notes(event)} />
                </div>
                <DocumentStub
                  event={event}
                  documents={documents}
                  onDocuments={onDocuments}
                  onOpenDocument={onOpenDocument}
                />
                <PeopleStrip trip={trip} event={event} label="Пассажиры" />
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyBookings
          kind="tickets"
          onAdd={onAdd}
          onDocuments={() => onDocuments()}
        />
      )}
    </section>
  );
}

export function Accommodation({
  trip,
  documents,
  onEdit,
  onAdd,
  onDocuments,
  onOpenDocument,
}: SectionProps) {
  const events = ordered(trip.events.filter((event) => event.kind === "stay"));
  return (
    <section className="travel-section" aria-label="Жильё в поездке">
      <SectionHeading
        title="Жильё"
        action="Добавить жильё"
        onAdd={events.length ? onAdd : undefined}
      />
      {events.length ? (
        <div className="booking-list">
          {events.map((event) => (
            <article className="booking-card hotel-card" key={event.id}>
              <div className="booking-main">
                <header className="booking-heading">
                  <span className="booking-symbol hotel-tone">
                    <BedDouble size={26} strokeWidth={1.7} />
                  </span>
                  <div>
                    <button
                      className="booking-title"
                      onClick={() => onEdit(event)}
                    >
                      {event.title}
                    </button>
                  </div>
                </header>
                <div className="stay-dates">
                  <div>
                    <span className="ticket-stop-label">Заселение</span>
                    <strong>
                      {formatDate(event.date, {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
                    </strong>
                    <time dateTime={`${event.date}T${event.time}`}>
                      {event.time} <small>· {zoneCity(event.timeZone)}</small>
                    </time>
                  </div>
                  <ArrowRight size={20} aria-hidden="true" />
                  <div>
                    <span className="ticket-stop-label">Выселение</span>
                    {event.endLocal ? (
                      <>
                        <strong>
                          {formatDate(event.endLocal.slice(0, 10), {
                            day: "numeric",
                            month: "long",
                            year: "numeric",
                          })}
                        </strong>
                        <time dateTime={event.endLocal}>
                          {event.endLocal.slice(11)}{" "}
                          <small>
                            · {event.endTimeZone && zoneCity(event.endTimeZone)}
                          </small>
                        </time>
                      </>
                    ) : (
                      <span>Не указано</span>
                    )}
                  </div>
                </div>
                {event.location ? (
                  <a
                    className="stay-location"
                    href={mapLink(event.location)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <MapPin size={17} />
                    <span>{event.location}</span>
                    <ArrowUpRight size={16} />
                  </a>
                ) : null}
                <BookingNotes text={notes(event)} />
              </div>
              <DocumentStub
                event={event}
                documents={documents}
                onDocuments={onDocuments}
                onOpenDocument={onOpenDocument}
              />
              <PeopleStrip trip={trip} event={event} label="Гости" />
            </article>
          ))}
        </div>
      ) : (
        <EmptyBookings
          kind="stays"
          onAdd={onAdd}
          onDocuments={() => onDocuments()}
        />
      )}
    </section>
  );
}

export function People({
  trip,
  documents,
  onEditMembers,
  onOpenRooms,
  onEvent,
  onDocuments,
  onPeopleApplied,
  onSaveTrip,
}: {
  trip: Trip;
  documents: StoredDocument[];
  /** Saves the trip, e.g. after marking a person in events. */
  onSaveTrip: (trip: Trip) => Promise<void>;
  onEditMembers: () => void;
  onOpenRooms: () => void;
  onEvent: (event: TripEvent) => void;
  onDocuments: (eventId?: string) => void;
  onPeopleApplied: (trip: Trip) => Promise<void>;
}) {
  const [assigning, setAssigning] = useState<string>();
  return (
    <section className="travel-section" aria-label="Люди в поездке">
      <SectionHeading
        title="Люди"
        action="Управлять участниками"
        onAdd={onEditMembers}
      />
      <PeopleDuplicates trip={trip} onApplied={onPeopleApplied} />
      <div className="people-room-link">
        <p className="muted">
          Свяжите участников с аккаунтами в общей комнате.
        </p>
        <button className="button secondary" onClick={onOpenRooms}>
          <Users size={18} aria-hidden="true" /> Пригласить и связать
        </button>
      </div>
      {trip.members.length ? (
        <div className="people-list">
          {trip.members.map((person) => {
            const events = ordered(eventsForMember(trip, person.id));
            const sources = documents.filter(
              (document) =>
                document.people?.some(
                  (source) => source.memberId === person.id,
                ) ||
                document.recognition?.result?.events.some((event) =>
                  documentPeople(event.details).some((name) => {
                    const ids = matchingPersonIds(
                      name,
                      trip.members,
                      document.people ?? [],
                    );
                    return ids.length === 1 && ids[0] === person.id;
                  }),
                ),
            );
            return (
              <article className="person-card" key={person.id}>
                <div className="person-card-header">
                  <span
                    className="person-initials person-initials-large"
                    aria-hidden="true"
                  >
                    {initials(person.name)}
                  </span>
                  <div>
                    <h3>{person.name}</h3>
                    <p>
                      {sources.length ? "Указан в документах" : "В поездке"}
                    </p>
                  </div>
                </div>
                <div className="person-bookings">
                  {events.length ? (
                    <>
                      {events.slice(0, SHOWN_EVENTS).map((event) => (
                        <PersonEvent
                          key={event.id}
                          event={event}
                          onEvent={onEvent}
                        />
                      ))}
                      {events.length > SHOWN_EVENTS ? (
                        <details className="person-more">
                          <summary>
                            Ещё{" "}
                            {countOf(events.length - SHOWN_EVENTS, EVENT_WORDS)}
                          </summary>
                          {events.slice(SHOWN_EVENTS).map((event) => (
                            <PersonEvent
                              key={event.id}
                              event={event}
                              onEvent={onEvent}
                            />
                          ))}
                        </details>
                      ) : null}
                    </>
                  ) : (
                    <p className="person-no-events">
                      События пока не назначены
                    </p>
                  )}
                  {trip.events.length ? (
                    <button
                      type="button"
                      className="person-assign"
                      onClick={() => setAssigning(person.id)}
                    >
                      <Plus size={17} aria-hidden="true" />
                      <span>Добавить в события…</span>
                    </button>
                  ) : null}
                </div>
                {sources.length ? (
                  <details className="person-sources">
                    <summary>Документы · {sources.length}</summary>
                    {sources.map((document) => (
                      <button
                        key={document.id}
                        onClick={() =>
                          onDocuments(
                            linkedEventIds(document).find((id) =>
                              events.some((event) => event.id === id),
                            ),
                          )
                        }
                      >
                        <FileText size={16} />
                        <span>{document.name}</span>
                        <ArrowUpRight size={15} />
                      </button>
                    ))}
                  </details>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="travel-empty">
          <span className="travel-empty-icon">
            <Users size={30} strokeWidth={1.5} />
          </span>
          <h3>С кем отправимся в поездку?</h3>
          <p>
            Добавьте участников вручную. При распознавании билета или брони
            здесь появятся указанные в документе пассажиры и гости.
          </p>
          <button className="button primary" onClick={onEditMembers}>
            <Plus size={18} />
            Добавить участников
          </button>
        </div>
      )}
      {assigning ? (
        <MemberEventsDialog
          trip={trip}
          memberId={assigning}
          onSave={onSaveTrip}
          onClose={() => setAssigning(undefined)}
        />
      ) : null}
      {documents.length ? (
        <details className="people-document-tools">
          <summary>Найти людей в документах</summary>
          <PeopleDiscovery
            trip={trip}
            documents={documents}
            onApplied={onPeopleApplied}
          />
        </details>
      ) : null}
    </section>
  );
}
