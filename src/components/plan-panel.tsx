"use client";
import type { ReactNode } from "react";
import type { StoredDocument, Trip, TripEvent } from "@/lib/model";
import { AtlasDaySelect, type AtlasTab } from "./atlas-chrome";
import { Timeline } from "./timeline";
import { TodayCard } from "./today-card";

const SEGMENTS = [
  { id: "plan", label: "План" },
  { id: "tickets", label: "Билеты" },
  { id: "stays", label: "Жильё" },
] as const;

/** The plan sheet over the map: Today card, day picker and day timeline. */
export function PlanPanel({
  trip,
  documents,
  days,
  date,
  isToday,
  expanded,
  filter,
  notice,
  onToggleExpanded,
  onDate,
  onNavigate,
  onEvent,
  onAddEvent,
  onDocuments,
  onOpenDocument,
}: {
  /** The trip as shown (already filtered by "only mine" when it is on). */
  trip: Trip;
  documents: StoredDocument[];
  days: string[];
  date: string;
  isToday: boolean;
  expanded: boolean;
  filter: ReactNode;
  /** Shown above the Today card, e.g. the backup reminder. */
  notice?: ReactNode;
  /** Only over the map: the sheet can be pulled up to cover it. */
  onToggleExpanded?: () => void;
  onDate: (date: string) => void;
  onNavigate: (tab: AtlasTab) => void;
  onEvent: (event: TripEvent) => void;
  onAddEvent: () => void;
  onDocuments: (eventId?: string) => void;
  onOpenDocument: (documentId: string) => void;
}) {
  return (
    <>
      {onToggleExpanded ? (
        <button
          className="atlas-sheet-handle"
          aria-label={expanded ? "Свернуть план" : "Развернуть план"}
          aria-expanded={expanded}
          onClick={onToggleExpanded}
        >
          <span />
        </button>
      ) : null}
      {notice}
      <TodayCard
        trip={trip}
        documents={documents}
        onEvent={onEvent}
        onOpenDocument={onOpenDocument}
      />
      <div className="atlas-sheet-heading">
        <h1>{isToday ? "Маршрут сегодня" : "Маршрут на день"}</h1>
        <AtlasDaySelect days={days} date={date} onChange={onDate} />
      </div>
      <nav className="atlas-segments" aria-label="Бронирования поездки">
        {SEGMENTS.map((item) => (
          <button
            key={item.id}
            aria-current={item.id === "plan" ? "page" : undefined}
            className={item.id === "plan" ? "active" : ""}
            onClick={() => onNavigate(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {filter}
      <Timeline
        compact
        trip={trip}
        date={date}
        documents={documents}
        onEdit={onEvent}
        onAdd={onAddEvent}
        onDocuments={onDocuments}
      />
    </>
  );
}
