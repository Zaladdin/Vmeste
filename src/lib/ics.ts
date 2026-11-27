import { eventKinds, instantOf, type Trip, type TripEvent } from "./model";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Assumed length when an event has no end: enough to block the slot. */
const DEFAULT_LENGTH: Record<TripEvent["kind"], number> = {
  flight: 2 * HOUR,
  transport: HOUR,
  activity: HOUR,
  stay: HOUR,
};

interface Alarm {
  /** RFC 5545 duration before the start (or end, see related). */
  before: string;
  text: string;
  related?: "END";
}

/** Reminders that matter on a trip: check-in, leaving, checking out. */
function alarmsFor(event: TripEvent): Alarm[] {
  switch (event.kind) {
    case "flight":
      return [
        { before: "P1D", text: `Онлайн-регистрация: ${event.title}` },
        { before: "PT3H", text: `Вылет через 3 часа: ${event.title}` },
      ];
    case "transport":
      return [
        { before: "PT1H", text: `Отправление через час: ${event.title}` },
      ];
    case "stay":
      return [
        { before: "PT2H", text: `Заселение через 2 часа: ${event.title}` },
        ...(event.endLocal
          ? [
              {
                before: "PT1H",
                text: `Выселение через час: ${event.title}`,
                related: "END" as const,
              },
            ]
          : []),
      ];
    default:
      return [{ before: "PT30M", text: `Через 30 минут: ${event.title}` }];
  }
}

/** UTC timestamp in iCalendar form, e.g. 20270510T050000Z. */
export function icsTime(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** Escape text values: backslash, comma, semicolon and line breaks. */
export function icsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Fold lines longer than 75 octets (UTF-8), never splitting a character. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = parts.length ? 74 : 75; // continuation lines start with a space
    if (size + bytes > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function eventLines(event: TripEvent, stamp: string): string[] {
  const start = instantOf(`${event.date}T${event.time}`, event.timeZone);
  const end =
    event.endLocal && event.endTimeZone
      ? instantOf(event.endLocal, event.endTimeZone)
      : start + DEFAULT_LENGTH[event.kind];
  const lines = [
    "BEGIN:VEVENT",
    `UID:${event.id}@vmeste`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${icsTime(start)}`,
    `DTEND:${icsTime(Math.max(end, start))}`,
    `SUMMARY:${icsText(`${eventKinds[event.kind]}: ${event.title}`)}`,
  ];
  if (event.location) lines.push(`LOCATION:${icsText(event.location)}`);
  if (event.details) lines.push(`DESCRIPTION:${icsText(event.details)}`);
  for (const alarm of alarmsFor(event))
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsText(alarm.text)}`,
      alarm.related
        ? `TRIGGER;RELATED=END:-${alarm.before}`
        : `TRIGGER:-${alarm.before}`,
      "END:VALARM",
    );
  lines.push("END:VEVENT");
  return lines;
}

/**
 * A calendar file with every event of the trip at its exact moment (UTC, so
 * no time zone tables are needed) and reminders before departures and
 * check-outs. Re-importing updates events by their stable UID.
 */
export function tripCalendar(trip: Trip, now: number = Date.now()): string {
  const stamp = icsTime(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vmeste//Trip plan//RU",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(trip.title)}`,
    ...trip.events.flatMap((event) => eventLines(event, stamp)),
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
