"use client";
import type { ReactNode } from "react";
import { Map as MapIcon } from "lucide-react";
import type { StoredDocument, Trip, TripEvent } from "@/lib/model";
import { AtlasDayStrip } from "./atlas-chrome";
import { Timeline } from "./timeline";
import { TodayCard } from "./today-card";

/** The plan sheet over the map: Today card, day picker and day timeline. */
export function PlanPanel({
  trip,
  documents,
  days,
  date,
  today,
  expanded,
  filter,
  notice,
  onToggleExpanded,
  onDate,
  onShowMap,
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
  /** Today in the trip's time zone. */
  today: string;
  expanded: boolean;
  filter: ReactNode;
  /** Shown above the Today card, e.g. the backup reminder. */
  notice?: ReactNode;
  /** Only over the map: the sheet can be pulled up to cover it. */
  onToggleExpanded?: () => void;
  onDate: (date: string) => void;
  /** Only in the list view: opens the map for the chosen day. */
  onShowMap?: () => void;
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
        <h1>{date === today ? "Маршрут сегодня" : "Маршрут на день"}</h1>
        {onShowMap ? (
          <button
            className="button secondary atlas-show-map"
            onClick={onShowMap}
          >
            <MapIcon size={17} aria-hidden="true" />
            На карте
          </button>
        ) : null}
      </div>
      <AtlasDayStrip days={days} date={date} today={today} onChange={onDate} />
      {filter}
      <Timeline
        compact
        trip={trip}
        date={date}
        documents={documents}
        onEdit={onEvent}
        onAdd={onAddEvent}
        onDocuments={onDocuments}
        onOpenDocument={onOpenDocument}
      />
    </>
  );
}
