"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BedDouble, Plane, TriangleAlert } from "lucide-react";
import { createCityResolver, type CityDirectory } from "@/lib/cities";
import { buildCityIndex, directoryPersonOf } from "@/lib/city-overview";
import {
  buildGroupOverview,
  type ConflictKind,
  type GroupConflict,
  type StayGroup,
  type TravelGroup,
} from "@/lib/group-overview";
import { formatDate } from "@/lib/model";
import type { PeopleSnapshot } from "@/lib/storage";
import { useAccountStorage } from "./account-storage";
import "./people-directory.css";
import "./cities.css";

const ALL = "";
const short = (day: string) =>
  formatDate(day, { day: "numeric", month: "short" });
const names = (people: { name: string }[]) =>
  people.map((p) => p.name).join(", ");

const conflictLabels: Record<ConflictKind, string> = {
  "activity-overlap": "Два плана в одно время",
  "other-city": "Другой город",
  "move-overlap": "Переезды пересекаются",
  "double-stay": "Два отеля сразу",
};

export function TravelItem({ group }: { group: TravelGroup }) {
  return (
    <li>
      <time>
        {short(group.departDay)}
        <br />
        {group.departTime}
      </time>
      <span>
        <strong>
          {group.from.name} → {group.to.name}
        </strong>
        <small>{names(group.people)}</small>
        <small>
          {group.titles.join(" · ")} · {group.departZone}
          {group.arriveTime
            ? ` · прибытие ${group.arriveTime} ${group.arriveZone ?? ""}`
            : ""}
        </small>
      </span>
      <span className="group-count">{group.people.length}</span>
    </li>
  );
}

export function StayItem({ group }: { group: StayGroup }) {
  return (
    <li>
      <time>{group.city.name}</time>
      <span>
        <strong>{group.title}</strong>
        {group.location ? <small>{group.location}</small> : null}
        {group.guests.map((guest, index) => (
          <small key={`${guest.person.key}-${index}`}>
            {guest.person.name}: {short(guest.firstDay)} –{" "}
            {short(guest.lastDay)}
          </small>
        ))}
      </span>
      <span className="group-count">
        {new Set(group.guests.map((g) => g.person.key)).size}
      </span>
    </li>
  );
}

export function ConflictItem({
  conflict,
  onOpenTrip,
}: {
  conflict: GroupConflict;
  onOpenTrip: (tripId: string) => void;
}) {
  return (
    <li>
      <time>{short(conflict.day)}</time>
      <span>
        <strong>
          {conflict.person.name} · {conflictLabels[conflict.kind]}
        </strong>
        <small>{conflict.message}</small>
      </span>
      <button
        type="button"
        className="link-button"
        onClick={() => onOpenTrip(conflict.tripIds[0])}
      >
        Открыть
      </button>
    </li>
  );
}

/** Who travels and stays together, and schedule problems, across trips. */
export function GroupOverviewView({
  initialTripId,
  onOpenTrip,
}: {
  initialTripId?: string;
  onOpenTrip: (tripId: string) => void;
}) {
  const { loadPeopleDirectory, loadCityDirectory } = useAccountStorage();
  const [data, setData] = useState<{
    people: PeopleSnapshot;
    cities: CityDirectory;
  } | null>(null);
  const [error, setError] = useState("");
  const [tripId, setTripId] = useState(initialTripId ?? ALL);
  const [showSingles, setShowSingles] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    Promise.all([loadPeopleDirectory(), loadCityDirectory()])
      .then(([people, cities]) => {
        if (alive.current) setData({ people, cities });
      })
      .catch((failure: unknown) => {
        if (alive.current)
          setError(
            failure instanceof Error
              ? failure.message
              : "Не удалось собрать обзор группы.",
          );
      });
    return () => {
      alive.current = false;
    };
  }, [loadPeopleDirectory, loadCityDirectory]);

  const overview = useMemo(() => {
    if (!data) return null;
    const { trips, directory } = data.people;
    const chosen = tripId ? trips.filter((t) => t.id === tripId) : trips;
    return buildGroupOverview(
      buildCityIndex(
        chosen,
        createCityResolver(data.cities),
        directoryPersonOf(directory, trips),
      ),
    );
  }, [data, tripId]);

  if (!data || !overview)
    return error ? (
      <p className="form-error" role="alert">
        {error}
      </p>
    ) : (
      <p className="muted" role="status">
        Собираем обзор группы…
      </p>
    );

  const together = overview.travel.filter((g) => g.people.length > 1);
  const singles = overview.travel.filter((g) => g.people.length <= 1);
  const shared = overview.stays.filter((g) => g.together);
  const trips = data.people.trips;
  return (
    <div className="people-directory group-overview">
      <div className="section-row">
        <p className="muted">
          Одинаковые рейсы и поезда собраны вместе, даже если билеты куплены
          отдельно. Один человек в разных поездках считается один раз.
        </p>
        {trips.length > 1 ? (
          <label className="group-filter">
            Поездка
            <select
              value={tripId}
              onChange={(event) => setTripId(event.target.value)}
            >
              <option value={ALL}>Все поездки</option>
              {trips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <section className="city-section" aria-label="Накладки">
        <h4>
          <TriangleAlert size={18} aria-hidden /> Накладки
          {overview.conflicts.length ? ` · ${overview.conflicts.length}` : ""}
        </h4>
        {overview.conflicts.length ? (
          <ul className="city-items">
            {overview.conflicts.map((conflict, index) => (
              <ConflictItem
                key={`${conflict.person.key}-${conflict.eventIds.join("-")}-${index}`}
                conflict={conflict}
                onOpenTrip={onOpenTrip}
              />
            ))}
          </ul>
        ) : (
          <p className="muted">Накладок в расписании не найдено.</p>
        )}
      </section>

      <section className="city-section" aria-label="Едут вместе">
        <h4>
          <Plane size={18} aria-hidden /> Едут вместе
          {together.length ? ` · ${together.length}` : ""}
        </h4>
        {together.length ? (
          <ul className="city-items">
            {together.map((group) => (
              <TravelItem key={group.key} group={group} />
            ))}
          </ul>
        ) : (
          <p className="muted">Общих рейсов и поездов нет.</p>
        )}
        {singles.length ? (
          <button
            type="button"
            className="button secondary"
            onClick={() => setShowSingles(!showSingles)}
            aria-expanded={showSingles}
          >
            {showSingles ? "Скрыть" : "Показать"} поездки по одному (
            {singles.length})
          </button>
        ) : null}
        {showSingles ? (
          <ul className="city-items">
            {singles.map((group) => (
              <TravelItem key={group.key} group={group} />
            ))}
          </ul>
        ) : null}
      </section>

      <section className="city-section" aria-label="Живут вместе">
        <h4>
          <BedDouble size={18} aria-hidden /> Живут в одном отеле
          {shared.length ? ` · ${shared.length}` : ""}
        </h4>
        {shared.length ? (
          <ul className="city-items">
            {shared.map((group) => (
              <StayItem key={group.key} group={group} />
            ))}
          </ul>
        ) : (
          <p className="muted">
            Совпадений по отелям нет: для этого у проживаний должен совпадать
            адрес (или название, если адреса нет) и ночи.
          </p>
        )}
      </section>
    </div>
  );
}
