"use client";
import { useState, type FormEvent } from "react";
import { Dialog, FormError } from "./dialog";
import { formatDate, parseTrip, type Trip } from "@/lib/model";
import { canLeaveEvent, setMemberEvents } from "@/lib/my-events";

const byStart = (a: Trip["events"][number], b: Trip["events"][number]) =>
  `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`);

/** Marks one person in the trip's events from their card in "Люди". */
export function MemberEventsDialog({
  trip,
  memberId,
  onSave,
  onClose,
}: {
  trip: Trip;
  memberId: string;
  onSave: (trip: Trip) => Promise<void>;
  onClose: () => void;
}) {
  const person = trip.members.find((member) => member.id === memberId);
  const events = [...trip.events].sort(byStart);
  const [chosen, setChosen] = useState(
    () =>
      new Set(
        trip.events
          .filter((event) => event.memberIds.includes(memberId))
          .map((event) => event.id),
      ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = trip.events.some(
    (event) =>
      event.memberIds.length > 0 &&
      event.memberIds.includes(memberId) !== chosen.has(event.id),
  );
  function toggle(id: string, on: boolean) {
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  async function submit(submitEvent: FormEvent) {
    submitEvent.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave(parseTrip(setMemberEvents(trip, memberId, [...chosen])));
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не удалось сохранить. Попробуйте ещё раз.",
      );
      setBusy(false);
    }
  }
  if (!person) return null;
  return (
    <Dialog title={`События: ${person.name}`} onClose={onClose} dirty={dirty}>
      <form className="editor" onSubmit={submit}>
        <p className="muted">
          Отметьте события для участника «{person.name}». События без участников
          общие для всех — их можно изменить в самом событии.
        </p>
        {events.length ? (
          <fieldset className="member-event-list">
            <legend className="sr-only">События поездки</legend>
            {events.map((event) => {
              const shared = event.memberIds.length === 0;
              const locked = !shared && !canLeaveEvent(event, memberId);
              return (
                <label key={event.id}>
                  <input
                    type="checkbox"
                    checked={shared || chosen.has(event.id)}
                    disabled={shared || locked}
                    onChange={(change) =>
                      toggle(event.id, change.target.checked)
                    }
                  />
                  <span>
                    <strong>{event.title}</strong>
                    <small>
                      {formatDate(event.date, {
                        day: "numeric",
                        month: "short",
                      })}
                      , {event.time}
                      {shared
                        ? " · для всех"
                        : locked
                          ? " · единственный участник"
                          : ""}
                    </small>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : (
          <p className="muted">В поездке пока нет событий.</p>
        )}
        <FormError message={error} />
        <div className="form-actions">
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={busy}
          >
            Отмена
          </button>
          <button className="button primary" disabled={busy || !dirty}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
