/** Short facts about one event for its screen: when, how long, notes. */
import { instantOf, type TripEvent } from "./model";
import { countOf } from "./plural";
import { remainingText, untilText } from "./today";

const MINUTE = 60_000;
const DAY = 86_400_000;

const startOf = (event: TripEvent) =>
  instantOf(`${event.date}T${event.time}`, event.timeZone);
const endOf = (event: TripEvent) =>
  event.endLocal && event.endTimeZone
    ? instantOf(event.endLocal, event.endTimeZone)
    : undefined;

export const isTravel = (kind: TripEvent["kind"]): boolean =>
  kind === "flight" || kind === "transport";

/** "через 3 ч", "сейчас, ещё 1 ч" or "завершено"; empty when unknown. */
export function eventStatus(event: TripEvent, now: number): string {
  const start = startOf(event);
  if (start > now) return untilText(start - now);
  const end = endOf(event);
  if (end === undefined) return "";
  return now < end ? `сейчас, ${remainingText(end - now)}` : "завершено";
}

/** Nights for a stay, time on the way or length for the rest. */
export function eventLength(event: TripEvent): string {
  const end = endOf(event);
  if (end === undefined) return "";
  if (event.kind === "stay") {
    const nights = Math.round(
      (Date.parse(event.endLocal!.slice(0, 10)) - Date.parse(event.date)) / DAY,
    );
    return nights > 0
      ? countOf(nights, { one: "ночь", few: "ночи", many: "ночей" })
      : "";
  }
  const minutes = Math.round((end - startOf(event)) / MINUTE);
  if (minutes <= 0) return "";
  const parts = [
    [Math.floor(minutes / 1440), "дн."],
    [Math.floor((minutes % 1440) / 60), "ч"],
    [minutes % 60, "мин"],
  ] as const;
  const text = parts
    .filter(([value]) => value)
    .map(([value, unit]) => `${value} ${unit}`)
    .join(" ");
  return isTravel(event.kind) ? `в пути ${text}` : text;
}

/** Notes without the "Участники:" line that recognition adds. */
export function eventNotes(event: TripEvent): string {
  return event.details
    .split(/\r?\n/u)
    .filter((line) => !/^\s*Участники\s*:/iu.test(line))
    .join("\n")
    .trim();
}

export interface NotePart {
  text: string;
  /** Only http(s) addresses become links. */
  href?: string;
}

/** Punctuation after an address belongs to the sentence, a pair of brackets does not. */
function trimAddress(address: string): string {
  const count = (text: string, sign: string) => text.split(sign).length;
  let text = address;
  for (;;) {
    const last = text.at(-1) ?? "";
    const opening = { ")": "(", "]": "[" }[last];
    if (
      opening
        ? count(text, opening) >= count(text, last)
        : !/[.,;:!?]/u.test(last)
    )
      return text;
    text = text.slice(0, -1);
  }
}

/** Splits notes into plain text and web links. */
export function noteParts(notes: string): NotePart[] {
  const parts: NotePart[] = [];
  let rest = 0;
  for (const match of notes.matchAll(/https?:\/\/[^\s<>"«»]+/giu)) {
    const text = trimAddress(match[0]);
    if (!URL.canParse(text)) continue;
    if (match.index > rest)
      parts.push({ text: notes.slice(rest, match.index) });
    parts.push({ text, href: text });
    rest = match.index + text.length;
  }
  if (rest < notes.length) parts.push({ text: notes.slice(rest) });
  return parts;
}
