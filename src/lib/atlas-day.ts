import type { Trip } from "./model";

export function atlasDate(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: string) =>
    parts.find((part) => part.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function initialAtlasDay(trip: Trip, now = new Date()): string {
  const today = atlasDate(trip.timeZone, now);
  return today >= trip.startDate && today <= trip.endDate
    ? today
    : trip.startDate;
}

/** "сегодня" or "завтра" for a plan day, relative to today in the trip's zone. */
export function relativeDayLabel(
  day: string,
  today: string,
): "сегодня" | "завтра" | undefined {
  if (!today) return undefined;
  if (day === today) return "сегодня";
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return day === next.toISOString().slice(0, 10) ? "завтра" : undefined;
}
