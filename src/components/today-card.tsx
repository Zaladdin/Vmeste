"use client";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BedDouble,
  MapPin,
  Paperclip,
  Ticket,
} from "lucide-react";
import {
  formatDate,
  linkedEventIds,
  mapLink,
  type StoredDocument,
  type Trip,
  type TripEvent,
} from "@/lib/model";
import { atlasDate } from "@/lib/atlas-day";
import { currentStay, remainingText, untilText, upNext } from "@/lib/today";
import { kindIcons } from "./timeline";

/** The countdown refreshes twice a minute; seconds are never shown. */
const TICK_MS = 30_000;

const cityOf = (zone: string) =>
  zone.split("/").pop()?.replaceAll("_", " ") ?? zone;

function documentLabel(event: TripEvent): string {
  if (event.kind === "flight" || event.kind === "transport")
    return "Открыть билет";
  if (event.kind === "stay") return "Открыть бронь";
  return "Открыть документ";
}

/**
 * "Today" at the top of the plan: what is happening now or comes next, with a
 * countdown and the linked ticket one tap away. Hidden once the trip is over.
 */
export function TodayCard({
  trip,
  documents,
  onEvent,
  onOpenDocument,
}: {
  trip: Trip;
  documents: StoredDocument[];
  onEvent: (event: TripEvent) => void;
  onOpenDocument: (documentId: string) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    const wake = () => setNow(Date.now());
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  const item = upNext(trip, now);
  const stay = currentStay(trip, now);
  if (!item && !stay) return null;

  const beforeTrip = trip.startDate > atlasDate(trip.timeZone);
  const eyebrow =
    item?.phase === "now" ? "Сейчас" : beforeTrip ? "Начало поездки" : "Далее";
  const ticket =
    item &&
    documents.find((doc) => linkedEventIds(doc).includes(item.event.id));
  const Icon = item ? kindIcons[item.event.kind] : BedDouble;
  const dateLabel = (event: TripEvent) =>
    event.date === atlasDate(event.timeZone)
      ? ""
      : `${formatDate(event.date)} · `;

  return (
    <section
      className={`today-card${item?.phase === "now" ? " is-now" : ""}`}
      aria-label="Сегодня в поездке"
    >
      {item ? (
        <>
          <p className="today-eyebrow">
            <span className="today-dot" aria-hidden="true" />
            {eyebrow}
          </p>
          <div className="today-main">
            <span className="today-icon" aria-hidden="true">
              <Icon size={20} />
            </span>
            <div className="today-text">
              <button
                type="button"
                className="today-title"
                onClick={() => onEvent(item.event)}
              >
                {item.event.title}
              </button>
              <p className="today-when">
                {dateLabel(item.event)}
                {item.event.time} · {cityOf(item.event.timeZone)}
                <strong>
                  {item.phase === "now" && item.endsAt !== undefined
                    ? remainingText(item.endsAt - now)
                    : untilText(item.startsAt - now)}
                </strong>
              </p>
            </div>
          </div>
          <div className="today-actions">
            {ticket ? (
              <button
                type="button"
                className="button primary"
                onClick={() => onOpenDocument(ticket.id)}
              >
                {item.event.kind === "flight" ||
                item.event.kind === "transport" ? (
                  <Ticket size={17} aria-hidden="true" />
                ) : (
                  <Paperclip size={17} aria-hidden="true" />
                )}
                {documentLabel(item.event)}
              </button>
            ) : null}
            {item.event.location ? (
              <a
                className="button secondary"
                href={mapLink(item.event.location)}
                target="_blank"
                rel="noreferrer"
                aria-label={`Маршрут: ${item.event.location}`}
              >
                <MapPin size={17} aria-hidden="true" />
                Маршрут
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ) : null}
          </div>
        </>
      ) : null}
      {stay ? (
        <p className="today-stay">
          <BedDouble size={16} aria-hidden="true" />
          <span>
            Живёте: {stay.event.title} · выселение{" "}
            {stay.event.endLocal!.slice(0, 10) ===
            atlasDate(stay.event.endTimeZone!)
              ? "сегодня"
              : formatDate(stay.event.endLocal!.slice(0, 10))}{" "}
            в {stay.event.endLocal!.slice(11)}
          </span>
        </p>
      ) : null}
    </section>
  );
}
