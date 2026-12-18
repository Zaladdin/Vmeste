"use client";

import {
  PlaneLanding,
  PlaneTakeoff,
  BedDouble,
  MapPin,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatDate } from "@/lib/model";
import type {
  CityDay,
  CityMove,
  CityPlace,
  PersonRef,
} from "@/lib/city-overview";
import { zoneCity } from "@/lib/time-zones";

const names = (people: PersonRef[]) =>
  people.length ? people.map((p) => p.name).join(", ") : "Участники не указаны";

const zoneNote = (zone?: string) =>
  zone ? <small className="city-zone">{zoneCity(zone)}</small> : null;

function Section({
  icon,
  title,
  count,
  empty,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  return (
    <section className="city-section" aria-label={title}>
      <h4>
        {icon} {title}
        {count ? ` · ${count}` : ""}
      </h4>
      {count ? (
        <ul className="city-items">{children}</ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
    </section>
  );
}

function MoveItem({
  move,
  arrival,
  onOpenTrip,
}: {
  move: CityMove;
  arrival: boolean;
  onOpenTrip: (tripId: string) => void;
}) {
  const time = arrival ? (move.arriveTime ?? move.departTime) : move.departTime;
  const zone = arrival ? (move.arriveZone ?? move.departZone) : move.departZone;
  const other = arrival ? move.from.name : move.to.name;
  return (
    <li>
      <time>{time}</time>
      <span>
        <strong>
          {arrival ? "из" : "в"} {other} · {move.event.title}
        </strong>
        <small>{names(move.people)}</small>
        <small>
          {zoneNote(zone)}
          {arrival && !move.arriveTime ? " · время прибытия не указано" : ""}
        </small>
      </span>
      <button
        type="button"
        className="link-button"
        onClick={() => onOpenTrip(move.tripId)}
      >
        {move.tripTitle}
      </button>
    </li>
  );
}

function PlaceItem({
  place,
  onOpenTrip,
}: {
  place: CityPlace;
  onOpenTrip: (tripId: string) => void;
}) {
  const range =
    place.firstDay === place.lastDay
      ? place.event.time
      : `${formatDate(place.firstDay, { day: "numeric", month: "short" })} – ${formatDate(place.lastDay, { day: "numeric", month: "short" })}`;
  return (
    <li>
      <time>{range}</time>
      <span>
        <strong>{place.event.title}</strong>
        {place.event.location ? <small>{place.event.location}</small> : null}
        <small>{names(place.people)}</small>
        {place.inferred ? (
          <small className="city-inferred">
            Город не указан в событии — взят по последнему прибытию
          </small>
        ) : null}
      </span>
      <button
        type="button"
        className="link-button"
        onClick={() => onOpenTrip(place.tripId)}
      >
        {place.tripTitle}
      </button>
    </li>
  );
}

/** One city on one day: arrivals, departures, who is there, hotels, plans. */
export function CityDayView({
  day,
  onOpenTrip,
}: {
  day: CityDay;
  onOpenTrip: (tripId: string) => void;
}) {
  return (
    <div className="city-day">
      <Section
        icon={<Users size={18} aria-hidden />}
        title="Кто в городе"
        count={day.present.length}
        empty="По плану в этот день здесь никого нет."
      >
        <li className="city-present">{names(day.present)}</li>
      </Section>
      <Section
        icon={<PlaneLanding size={18} aria-hidden />}
        title="Прибывают"
        count={day.arrivals.length}
        empty="Прибытий нет."
      >
        {day.arrivals.map((move) => (
          <MoveItem
            key={move.tripId + move.event.id}
            move={move}
            arrival
            onOpenTrip={onOpenTrip}
          />
        ))}
      </Section>
      <Section
        icon={<PlaneTakeoff size={18} aria-hidden />}
        title="Уезжают"
        count={day.departures.length}
        empty="Отъездов нет."
      >
        {day.departures.map((move) => (
          <MoveItem
            key={move.tripId + move.event.id}
            move={move}
            arrival={false}
            onOpenTrip={onOpenTrip}
          />
        ))}
      </Section>
      <Section
        icon={<BedDouble size={18} aria-hidden />}
        title="Где живут"
        count={day.stays.length}
        empty="Жильё на этот день не найдено."
      >
        {day.stays.map((place) => (
          <PlaceItem
            key={place.tripId + place.event.id}
            place={place}
            onOpenTrip={onOpenTrip}
          />
        ))}
      </Section>
      <Section
        icon={<MapPin size={18} aria-hidden />}
        title="Планы"
        count={day.events.length}
        empty="Мест и прогулок в этот день нет."
      >
        {day.events.map((place) => (
          <PlaceItem
            key={place.tripId + place.event.id}
            place={place}
            onOpenTrip={onOpenTrip}
          />
        ))}
      </Section>
    </div>
  );
}
