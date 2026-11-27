"use client";

import {
  BedDouble,
  ChevronDown,
  Ellipsis,
  MapPin,
  Ticket,
  Users,
} from "lucide-react";
import { formatDate, type Trip } from "@/lib/model";

export type AtlasTab =
  "plan" | "tickets" | "stays" | "people" | "documents" | "places" | "expenses";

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
        { id: "plan", label: "Карта", Icon: MapPin },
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
          <Icon
            size={26}
            strokeWidth={1.8}
            fill={id === "plan" && tab === id ? "currentColor" : "none"}
          />
          <span>{label}</span>
        </button>
      ))}
      <button
        onClick={onMore}
        aria-haspopup="dialog"
        className={
          moreOpen || ["documents", "places"].includes(tab) ? "active" : ""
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

export function AtlasDaySelect({
  days,
  date,
  onChange,
}: {
  days: string[];
  date: string;
  onChange: (date: string) => void;
}) {
  return (
    <label className="atlas-day-select">
      <span className="sr-only">День поездки</span>
      <select value={date} onChange={(event) => onChange(event.target.value)}>
        {days.map((day) => (
          <option key={day} value={day}>
            {formatDate(day, { day: "numeric", month: "long" })}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </label>
  );
}
