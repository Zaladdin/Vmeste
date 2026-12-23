import { canonicalJson } from "./canonical";
import { formatMoney } from "./expenses";
import { formatDate, type Trip, type TripEvent } from "./model";

const NOTE_LENGTH = 160;
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
type DateText = (date: string) => string;
/** The year matters only when it is what changed. */
function dateText(...days: string[]): DateText {
  const years = new Set(days.map((day) => day.slice(0, 4)));
  return (date) =>
    years.size > 1
      ? formatDate(date, { day: "numeric", month: "long", year: "numeric" })
      : formatDate(date);
}
const when = (event: TripEvent, text: DateText = formatDate) =>
  `${text(event.date)}, ${event.time}`;
const ending = (event: TripEvent, text: DateText) => {
  if (!event.endLocal) return "не указано";
  const [date, time] = event.endLocal.split("T");
  return `${text(date)}, ${time}`;
};
const cost = ({ price }: TripEvent) =>
  price ? formatMoney(price.amount, price.currency) : "не указана";
const note = (text: string) =>
  text.length > NOTE_LENGTH ? `${text.slice(0, NOTE_LENGTH).trimEnd()}…` : text;

function eventChanges(before: TripEvent, after: TripEvent): string[] {
  const name = `«${after.title}»`;
  const lines: string[] = [];
  const text = dateText(before.date, after.date);
  const endText = dateText(
    before.endLocal ?? after.endLocal ?? "",
    after.endLocal ?? before.endLocal ?? "",
  );
  if (before.title !== after.title)
    lines.push(`«${before.title}» теперь ${name}`);
  if (before.date === after.date && before.time !== after.time)
    lines.push(
      `${name}, ${formatDate(after.date)}: ${before.time} → ${after.time}`,
    );
  else if (before.date !== after.date)
    lines.push(`${name}: ${when(before, text)} → ${when(after, text)}`);
  else if (before.timeZone !== after.timeZone)
    lines.push(`${name}: изменился часовой пояс`);
  if (before.endLocal !== after.endLocal)
    lines.push(
      `${name}, окончание: ${ending(before, endText)} → ${ending(after, endText)}`,
    );
  else if (before.endTimeZone !== after.endTimeZone)
    lines.push(`${name}: изменился часовой пояс окончания`);
  if (before.location !== after.location)
    lines.push(`${name}, место: ${after.location || "не указано"}`);
  if (!same(before.price, after.price))
    lines.push(`${name}, цена: ${cost(before)} → ${cost(after)}`);
  if (before.details !== after.details)
    lines.push(
      after.details
        ? `${name}, заметка: ${note(after.details)}`
        : `${name}: заметка убрана`,
    );
  if (
    !same([...before.memberIds].sort(), [...after.memberIds].sort()) ||
    before.kind !== after.kind
  )
    lines.push(`${name}: изменились участники или тип события`);
  return lines;
}

/**
 * What the organizer changed between two versions of the plan, in words.
 * `copy`: the friend's trip, where an edited event may outlive its removal.
 */
export function planChanges(before: Trip, after: Trip, copy?: Trip): string[] {
  const text = dateText(
    before.startDate,
    after.startDate,
    before.endDate,
    after.endDate,
  );
  const dates = (trip: Trip) =>
    `${text(trip.startDate)} — ${text(trip.endDate)}`;
  const kept = new Set(copy?.events.map((event) => event.id));
  const oldEvents = new Map(before.events.map((event) => [event.id, event]));
  const newIds = new Set(after.events.map((event) => event.id));
  const oldPeople = new Map(before.members.map((m) => [m.id, m.name]));
  const newPeople = new Set(after.members.map((m) => m.id));
  const events = [...after.events].sort((a, b) =>
    `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`),
  );
  return [
    ...(before.title !== after.title ? [`Название: ${after.title}`] : []),
    ...(before.destination !== after.destination
      ? [`Куда: ${after.destination}`]
      : []),
    ...(dates(before) !== dates(after)
      ? [`Даты поездки: ${dates(before)} → ${dates(after)}`]
      : []),
    ...(before.timeZone !== after.timeZone
      ? ["Изменился часовой пояс поездки"]
      : []),
    ...events.flatMap((event) => {
      const old = oldEvents.get(event.id);
      return old
        ? eventChanges(old, event)
        : [`Добавлено: «${event.title}», ${when(event)}`];
    }),
    ...before.events
      .filter((event) => !newIds.has(event.id))
      .map((event) =>
        kept.has(event.id)
          ? `Организатор убрал «${event.title}», но у вас оно осталось с вашими правками`
          : `Убрано: «${event.title}», ${when(event)}`,
      ),
    ...after.members.flatMap((person) => {
      const old = oldPeople.get(person.id);
      if (old === undefined) return [`Новый участник: ${person.name}`];
      return old === person.name ? [] : [`${old} теперь ${person.name}`];
    }),
    ...before.members
      .filter((person) => !newPeople.has(person.id))
      .map((person) => `Убран участник: ${person.name}`),
  ];
}
