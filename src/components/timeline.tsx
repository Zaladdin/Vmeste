"use client";
import { useEffect } from "react";
import { zoneCity } from "@/lib/time-zones";
import {
  BedDouble,
  Plane,
  Footprints,
  TrainFront,
  Plus,
  Ellipsis,
  MapPin,
  Paperclip,
  ArrowUpRight,
  Ticket,
} from "lucide-react";
import {
  eventKinds,
  eventsForDay,
  isArrivalOnDay,
  formatDate,
  mapLink,
  linkedEventIds,
  instantOf,
  type Trip,
  type TripEvent,
  type StoredDocument,
} from "@/lib/model";
import { OpenEventDocuments } from "./event-documents";

const EVENT_MENU = "details.atlas-event-menu";

/** One event menu at a time; a tap elsewhere or Escape closes it. */
function useEventMenus() {
  useEffect(() => {
    const closeAll = (except?: Element | null) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>(
        `${EVENT_MENU}[open]`,
      ))
        if (menu !== except) menu.open = false;
    };
    const pointer = (event: PointerEvent) =>
      closeAll((event.target as Element | null)?.closest(EVENT_MENU));
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const open = document.querySelector<HTMLDetailsElement>(
        `${EVENT_MENU}[open]`,
      );
      if (!open) return;
      closeAll();
      open.querySelector("summary")?.focus();
    };
    const toggle = (event: Event) => {
      const menu = event.target as HTMLDetailsElement;
      if (menu.matches?.(EVENT_MENU) && menu.open) closeAll(menu);
    };
    document.addEventListener("pointerdown", pointer);
    document.addEventListener("keydown", key);
    document.addEventListener("toggle", toggle, true);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      document.removeEventListener("keydown", key);
      document.removeEventListener("toggle", toggle, true);
    };
  }, []);
}

export const kindIcons = {
  flight: Plane,
  stay: BedDouble,
  activity: Footprints,
  transport: TrainFront,
};
export function Timeline({
  trip,
  date,
  documents,
  onEdit,
  onAdd,
  onDocuments,
  onOpenDocument,
  compact = false,
}: {
  trip: Trip;
  date: string;
  documents: StoredDocument[];
  onEdit: (item: TripEvent) => void;
  onAdd: () => void;
  onDocuments: (eventId: string) => void;
  onOpenDocument: (documentId: string) => void;
  compact?: boolean;
}) {
  useEventMenus();
  const events = eventsForDay(trip.events, date);
  const overnight = trip.events.filter(
    (e) =>
      e.kind === "stay" &&
      e.date < date &&
      e.endLocal &&
      e.endLocal.slice(0, 10) >= date,
  );
  return (
    <section
      className={`timeline atlas-timeline${compact ? " is-compact" : ""}`}
      aria-label="События выбранного дня"
    >
      <h2 className={compact ? "atlas-timeline-heading-hidden" : "day-heading"}>
        {formatDate(date, { weekday: "long", day: "numeric", month: "long" })}
      </h2>
      {overnight.map((e) => (
        <div className="ongoing-stay" key={e.id}>
          <BedDouble size={18} aria-hidden="true" />
          <span className="ongoing-stay-text">
            <span>
              {e.title}
              {e.endLocal?.startsWith(date)
                ? ` · выселение в ${e.endLocal.slice(11)}`
                : " · ночуем здесь"}
            </span>
            {e.location ? <small>{e.location}</small> : null}
          </span>
          {e.location ? (
            <a
              className="text-button ongoing-stay-route"
              href={mapLink(e.location)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Маршрут: ${e.location}`}
            >
              Маршрут
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          ) : null}
          <button className="text-button" onClick={() => onEdit(e)}>
            Детали
          </button>
        </div>
      ))}
      {!events.length ? (
        <div className="empty-day">
          <span className="empty-icon">
            <Footprints size={28} />
          </span>
          <h3>День для новых впечатлений</h3>
          <p>
            Добавьте место, прогулку или переезд.
            <br />
            Можно оставить время для спонтанных планов.
          </p>
        </div>
      ) : (
        <div className="event-list">
          {events.map((item) => {
            const arrival = isArrivalOnDay(item, date);
            const local = arrival
              ? item.endLocal!
              : `${item.date}T${item.time}`;
            const zone = arrival ? item.endTimeZone! : item.timeZone;
            const Icon = kindIcons[item.kind];
            const docs = documents.filter((d) =>
              linkedEventIds(d).includes(item.id),
            );
            const documentLabel =
              item.kind === "flight" || item.kind === "transport"
                ? "Открыть билет"
                : item.kind === "stay"
                  ? "Бронь"
                  : "Документы";
            return (
              <article
                className={`event-row event-${item.kind}`}
                id={`timeline-event-${item.id}`}
                key={item.id}
              >
                <span className="timeline-dot" aria-hidden="true" />
                <div className="event-body">
                  <div className="event-title-row">
                    <time className="event-time" dateTime={local} title={zone}>
                      {local.slice(11)}
                    </time>
                    <button
                      className="event-title"
                      onClick={() => onEdit(item)}
                    >
                      {arrival
                        ? `${item.kind === "flight" ? "Прилёт" : "Прибытие"}: `
                        : ""}
                      {item.title}
                    </button>
                    <details className="atlas-event-menu">
                      <summary aria-label={`Действия: ${item.title}`}>
                        <Ellipsis size={20} aria-hidden="true" />
                      </summary>
                      <div
                        onClick={(event) => {
                          if (
                            (event.target as HTMLElement).closest("button, a")
                          )
                            event.currentTarget
                              .closest("details")
                              ?.removeAttribute("open");
                        }}
                      >
                        <button onClick={() => onEdit(item)}>
                          <Icon size={17} aria-hidden="true" /> Редактировать
                        </button>
                        <button onClick={() => onDocuments(item.id)}>
                          <Paperclip size={17} aria-hidden="true" />
                          {docs.length
                            ? "Все документы"
                            : "Прикрепить документ"}
                        </button>
                        {compact && item.location ? (
                          <a
                            href={mapLink(item.location)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Открыть адрес: ${item.location}`}
                          >
                            <MapPin size={17} aria-hidden="true" />
                            {item.kind === "flight"
                              ? " Открыть аэропорт"
                              : " Открыть адрес"}
                          </a>
                        ) : null}
                      </div>
                    </details>
                  </div>
                  <p className="atlas-event-zone">{zoneCity(zone)}</p>
                  {arrival ? (
                    <div className="event-end">
                      Отправление: {formatDate(item.date)}, {item.time} ·{" "}
                      {zoneCity(item.timeZone)}
                    </div>
                  ) : item.endLocal ? (
                    <div className="event-end">
                      {item.kind === "flight"
                        ? "Прилёт"
                        : item.kind === "stay"
                          ? "Выселение"
                          : "Окончание"}
                      :{" "}
                      {item.endLocal.slice(0, 10) !== date
                        ? `${formatDate(item.endLocal.slice(0, 10))}, `
                        : ""}
                      {item.endLocal.slice(11)}{" "}
                      <span>
                        · {item.endTimeZone ? zoneCity(item.endTimeZone) : ""}
                      </span>
                    </div>
                  ) : null}
                  <div className="atlas-event-actions">
                    {docs.length ? (
                      <OpenEventDocuments
                        documents={docs}
                        label={documentLabel}
                        eventTitle={item.title}
                        className={`atlas-document-action ${item.kind === "flight" || item.kind === "transport" ? "is-ticket" : ""}`}
                        icon={
                          item.kind === "flight" ||
                          item.kind === "transport" ? (
                            <Ticket size={18} aria-hidden="true" />
                          ) : (
                            <Paperclip size={17} aria-hidden="true" />
                          )
                        }
                        onOpenDocument={onOpenDocument}
                      />
                    ) : null}
                    {item.location ? (
                      <a
                        className="location-link atlas-address-action"
                        href={mapLink(item.location)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`${item.kind === "flight" ? "Аэропорт" : "Адрес"}: ${item.location}`}
                        title={item.location}
                      >
                        <MapPin size={17} aria-hidden="true" />
                        <span>
                          {item.kind === "flight" ? "Аэропорт" : "Адрес"}
                        </span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                  {item.details ? (
                    <details className="atlas-event-details">
                      <summary>Подробнее</summary>
                      <p className="event-details">{item.details}</p>
                    </details>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <button className="add-day-button" onClick={onAdd}>
        <Plus size={20} />
        Добавить в этот день
      </button>
    </section>
  );
}
export function Places({
  trip,
  onEdit,
  onAdd,
}: {
  trip: Trip;
  onEdit: (item: TripEvent) => void;
  onAdd: () => void;
}) {
  const places = trip.events
    .filter((e) => e.location)
    .sort(
      (a, b) =>
        instantOf(`${a.date}T${a.time}`, a.timeZone) -
        instantOf(`${b.date}T${b.time}`, b.timeZone),
    );
  return (
    <section className="places-section">
      <div className="section-heading">
        <div>
          <h2>Места поездки</h2>
          <p className="muted">
            Адреса из вашего плана. Маршрут откроется в Google Maps.
          </p>
        </div>
        <button className="button secondary" onClick={onAdd}>
          <Plus size={17} />
          Добавить место
        </button>
      </div>
      {places.length ? (
        places.map((item) => {
          const Icon = kindIcons[item.kind];
          return (
            <article className="place-row" key={item.id}>
              <span className="event-icon">
                <Icon size={22} />
              </span>
              <div>
                <button className="event-title" onClick={() => onEdit(item)}>
                  {item.title}
                </button>
                <p className="muted">{item.location}</p>
                <small>
                  {formatDate(item.date)} · {eventKinds[item.kind]}
                </small>
              </div>
              <a
                className="button secondary"
                href={mapLink(item.location)}
                target="_blank"
                rel="noreferrer"
              >
                На карте
                <ArrowUpRight size={16} />
              </a>
            </article>
          );
        })
      ) : (
        <div className="empty-day">
          <MapPin size={30} />
          <h3>Здесь будут ваши места</h3>
          <p>Добавьте событие с адресом — оно появится в этом списке.</p>
        </div>
      )}
    </section>
  );
}
