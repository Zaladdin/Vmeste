"use client";

import { useEffect, useRef } from "react";
import {
  BedDouble,
  CalendarDays,
  ChevronDown,
  Ellipsis,
  Ticket,
  Users,
} from "lucide-react";
import { relativeDayLabel } from "@/lib/atlas-day";
import { formatDate, type Trip } from "@/lib/model";

export type AtlasTab =
  | "plan"
  | "map"
  | "tickets"
  | "stays"
  | "people"
  | "documents"
  | "places"
  | "expenses"
  | "where";

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => [...part][0] ?? "")
    .join("")
    .toLocaleUpperCase("ru");
}

export function AtlasHeader({
  trips,
  trip,
  accountName,
  onTrip,
  onAccount,
  onCreate,
  onHome,
}: {
  trips: Trip[];
  trip?: Trip;
  accountName: string;
  onTrip: (trip: Trip) => void;
  onAccount: () => void;
  onCreate: () => void;
  onHome: () => void;
}) {
  return (
    <header className="atlas-header">
      <button
        className="atlas-wordmark"
        onClick={onHome}
        aria-label="Вместе — главная"
      >
        вместе
      </button>
      {trip ? (
        <div className="atlas-trip-select">
          <span className="atlas-trip-label" aria-hidden="true">
            {trip.destination}
          </span>
          <select
            aria-label="Выбрать поездку"
            value={trip.id}
            onChange={(event) => {
              const selected = trips.find(
                (item) => item.id === event.target.value,
              );
              if (selected) onTrip(selected);
            }}
          >
            {trips.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title} ·{" "}
                {formatDate(item.startDate, { day: "numeric", month: "short" })}{" "}
                —{" "}
                {formatDate(item.endDate, {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </option>
            ))}
          </select>
          <ChevronDown size={18} aria-hidden="true" />
        </div>
      ) : (
        <button className="atlas-create-pill" onClick={onCreate}>
          Новая поездка
        </button>
      )}
      <button
        className="atlas-profile"
        onClick={onAccount}
        aria-label="Аккаунт"
        title="Аккаунт"
      >
        {initials(accountName) || "Я"}
      </button>
    </header>
  );
}

export function AtlasNavigation({
  tab,
  disabled,
  onTab,
  onMore,
  moreOpen,
}: {
  tab: AtlasTab;
  disabled: boolean;
  onTab: (tab: AtlasTab) => void;
  onMore: () => void;
  moreOpen: boolean;
}) {
  return (
    <nav className="atlas-bottom-nav" aria-label="Разделы поездки">
      {[
        { id: "plan", label: "План", Icon: CalendarDays },
        { id: "tickets", label: "Билеты", Icon: Ticket },
        { id: "stays", label: "Жильё", Icon: BedDouble },
        { id: "people", label: "Люди", Icon: Users },
      ].map(({ id, label, Icon }) => (
        <button
          key={id}
          disabled={disabled}
          className={tab === id && !moreOpen ? "active" : ""}
          aria-current={tab === id && !moreOpen ? "page" : undefined}
          onClick={() => onTab(id as AtlasTab)}
        >
          <Icon size={26} strokeWidth={1.8} />
          <span>{label}</span>
        </button>
      ))}
      <button
        onClick={onMore}
        aria-haspopup="dialog"
        className={
          moreOpen ||
          ["map", "documents", "places", "expenses", "where"].includes(tab)
            ? "active"
            : ""
        }
      >
        <Ellipsis size={26} />
        <span>Ещё</span>
      </button>
    </nav>
  );
}

export function AtlasTravelers({
  trip,
  onPeople,
  onInvite,
}: {
  trip: Trip;
  onPeople: () => void;
  onInvite: () => void;
}) {
  return (
    <div className="atlas-travelers">
      <button
        onClick={onPeople}
        className="atlas-avatar-list"
        aria-label={`Люди в поездке: ${trip.members.length}`}
      >
        {trip.members.slice(0, 4).map((member) => (
          <span key={member.id} title={member.name}>
            {initials(member.name)}
          </span>
        ))}
        {!trip.members.length ? <Users size={22} /> : null}
        {trip.members.length > 4 ? (
          <span>+{trip.members.length - 4}</span>
        ) : null}
      </button>
      <button
        className="atlas-invite"
        onClick={onInvite}
        aria-label="Пригласить участников"
      >
        <Users size={18} />
        <span>Пригласить</span>
      </button>
    </div>
  );
}

/** Trip days as a row of chips, with today and tomorrow named. */
export function AtlasDayStrip({
  days,
  date,
  today,
  onChange,
}: {
  days: string[];
  date: string;
  /** Today in the trip's time zone, to name today and tomorrow. */
  today: string;
  onChange: (date: string) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [date]);
  return (
    <div
      className="atlas-day-strip"
      ref={strip}
      role="group"
      aria-label="День поездки"
    >
      {days.map((day) => {
        const relative = relativeDayLabel(day, today);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={day === date}
            aria-label={`${formatDate(day, { weekday: "long", day: "numeric", month: "long" })}${relative ? `, ${relative}` : ""}`}
            onClick={() => onChange(day)}
          >
            <span>{formatDate(day, { weekday: "short" })}</span>
            <strong>{formatDate(day, { day: "numeric" })}</strong>
            <small>{relative ?? formatDate(day, { month: "short" })}</small>
          </button>
        );
      })}
    </div>
  );
}
