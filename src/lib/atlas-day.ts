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
