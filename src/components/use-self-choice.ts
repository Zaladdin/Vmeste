"use client";
import { useEffect, useMemo, useState } from "react";
import type { Trip } from "@/lib/model";
import { onlyMyEvents, selfMember, type SelfChoice } from "@/lib/my-events";
import type { AccountStorage } from "@/lib/storage";

/**
 * "Who am I" and the "only mine" filter for the open trip, loaded and saved
 * per trip. `viewTrip` keeps its identity between renders, so the map does
 * not redraw its markers on unrelated updates.
 */
export function useSelfChoice(
  trip: Trip | undefined,
  storage: Pick<AccountStorage, "getSelfChoice" | "setSelfChoice">,
) {
  const { getSelfChoice, setSelfChoice } = storage;
  const tripId = trip?.id ?? "";
  const [choice, setChoice] = useState<SelfChoice>({ onlyMine: false });
  useEffect(() => {
    let cancelled = false;
    setChoice({ onlyMine: false });
    if (tripId)
      getSelfChoice(tripId)
        .then((saved) => {
          if (!cancelled) setChoice(saved);
        })
        .catch(() => {
          /* The filter simply starts off. */
        });
    return () => {
      cancelled = true;
    };
  }, [tripId, getSelfChoice]);

  const me = trip ? selfMember(trip, choice.memberId) : undefined;
  const onlyMine = choice.onlyMine && Boolean(me);
  const viewTrip = useMemo(
    () => (trip && onlyMine && me ? onlyMyEvents(trip, me) : trip),
    [trip, onlyMine, me],
  );
  function update(next: SelfChoice) {
    setChoice(next);
    if (tripId)
      void setSelfChoice(tripId, next).catch(() => {
        /* Kept for this session only. */
      });
  }
  return { me, onlyMine, viewTrip, update };
}
