import { instantOf, type Trip, type TripEvent } from "./model";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What the "Today" card shows: an event in progress or the next one. */
export interface UpNext {
  event: TripEvent;
  phase: "now" | "next";
  startsAt: number;
  endsAt?: number;
}

function startOf(event: TripEvent): number {
  return instantOf(`${event.date}T${event.time}`, event.timeZone);
}

function endOf(event: TripEvent): number | undefined {
  return event.endLocal && event.endTimeZone
    ? instantOf(event.endLocal, event.endTimeZone)
    : undefined;
}

/**
 * A flight, transfer or activity happening right now wins; otherwise the next
 * event to start. Stays are long, so an ongoing stay is reported separately
 * (see currentStay) and never hides what comes next.
 */
export function upNext(trip: Trip, now: number): UpNext | null {
  const timed = trip.events.map((event) => ({
    event,
    startsAt: startOf(event),
    endsAt: endOf(event),
  }));
  const ongoing = timed
    .filter(
      (item) =>
        item.event.kind !== "stay" &&
        item.startsAt <= now &&
        item.endsAt !== undefined &&
        now < item.endsAt,
    )
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  if (ongoing) return { ...ongoing, phase: "now" };
  const next = timed
    .filter((item) => item.startsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  return next ? { ...next, phase: "next" } : null;
}

/** The stay the travellers are in right now, with its check-out time. */
export function currentStay(
  trip: Trip,
  now: number,
): { event: TripEvent; endsAt: number } | null {
  for (const event of trip.events) {
    if (event.kind !== "stay") continue;
    const endsAt = endOf(event);
    if (endsAt !== undefined && startOf(event) <= now && now < endsAt)
      return { event, endsAt };
  }
  return null;
}

/** Short Russian countdown: "через 25 мин", "через 3 ч 10 мин", "через 4 дн.". */
export function untilText(ms: number): string {
  if (ms < MINUTE) return "сейчас";
  if (ms < HOUR) return `через ${Math.floor(ms / MINUTE)} мин`;
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    return minutes ? `через ${hours} ч ${minutes} мин` : `через ${hours} ч`;
  }
  return `через ${Math.round(ms / DAY)} дн.`;
}

/** Time left in an event in progress: "ещё 1 ч 20 мин". */
export function remainingText(ms: number): string {
  return untilText(ms)
    .replace("через", "ещё")
    .replace("сейчас", "меньше минуты");
}
