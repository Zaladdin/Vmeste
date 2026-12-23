"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, BedDouble, MapPin, Ticket } from "lucide-react";
import { formatMoney, formatSums, type Money } from "@/lib/expenses";
import { formatDate, type Trip, type TripEvent } from "@/lib/model";
import {
  costGroup,
  priceFromForm,
  tripCosts,
  usualCurrency,
  type CostGroupKey,
} from "@/lib/trip-costs";
import { Dialog, FormError } from "./dialog";
import { PriceFields } from "./price-fields";
import "./trip-costs.css";

const ICONS = { tickets: Ticket, stays: BedDouble, places: MapPin };

/** The sum of one kind of bookings above their list, leading to all costs. */
export function SectionCosts({
  trip,
  group: key,
  onlyMine = false,
  onOpen,
}: {
  trip: Trip;
  group: CostGroupKey;
  /** The trip was narrowed to the events of one person. */
  onlyMine?: boolean;
  onOpen: () => void;
}) {
  const { events, sums, missing } = costGroup(trip, key);
  if (!events.length) return null;
  return (
    <button type="button" className="section-costs" onClick={onOpen}>
      {sums.length ? (
        <span>
          {onlyMine ? "Только мои" : "Всего"}:{" "}
          <strong>{formatSums(sums)}</strong>
          {missing ? <small> · без цены: {missing}</small> : null}
        </span>
      ) : (
        <span>Указать цены</span>
      )}
      <ArrowUpRight size={16} aria-hidden="true" />
    </button>
  );
}

export function CardPrice({ price }: { price?: Money }) {
  if (!price) return null;
  return (
    <p className="card-price">
      Цена: <strong>{formatMoney(price.amount, price.currency)}</strong>
    </p>
  );
}

function PriceDialog({
  event,
  currency,
  onSave,
  onClose,
}: {
  event: TripEvent;
  /** Offered while the event has no price. */
  currency: string;
  onSave: (price?: Money) => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // An opening dialog moves the focus to its close button: Enter would close it.
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>('[name="price"]')?.focus();
  }, []);
  async function save(read: () => Money | undefined) {
    setBusy(true);
    setError("");
    try {
      await onSave(read());
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Не удалось сохранить цену. Попробуйте ещё раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  function submit(submitted: FormEvent<HTMLFormElement>) {
    submitted.preventDefault();
    const form = new FormData(submitted.currentTarget);
    void save(() => priceFromForm(form));
  }
  return (
    <Dialog title={event.title} onClose={onClose} dirty={dirty}>
      <form
        ref={form}
        className="editor"
        onSubmit={submit}
        onInput={() => setDirty(true)}
      >
        <PriceFields
          kind={event.kind}
          price={event.price}
          currency={currency}
        />
        <FormError message={error} />
        <div className="form-actions">
          {event.price ? (
            <button
              type="button"
              className="button danger-quiet"
              disabled={busy}
              onClick={() => void save(() => undefined)}
            >
              Убрать цену
            </button>
          ) : null}
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Отмена
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить цену"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** How much the tickets, the stays and the rest of the plan cost. */
export function TripCosts({
  trip,
  onPrice,
}: {
  trip: Trip;
  onPrice: (eventId: string, price?: Money) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string>();
  /** Several prices in a row are usually in the same currency. */
  const [lastCurrency, setLastCurrency] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  // Back to the row, to go on with the next one from the keyboard.
  useEffect(() => {
    if (!editing) opener.current?.focus();
  }, [editing]);
  const { groups, total } = tripCosts(trip);
  const event = trip.events.find((item) => item.id === editing);
  return (
    <section className="trip-costs" aria-label="Стоимость поездки">
      <div className="travel-section-heading">
        <h2>Стоимость поездки</h2>
      </div>
      {groups.length ? (
        <>
          {total.length ? (
            <p className="trip-costs-total">Всего: {formatSums(total)}</p>
          ) : null}
          <p className="expenses-note">
            {total.length
              ? "Это цены из плана, в расчёт долгов они не входят. Кто за что заплатил, записывайте ниже, в расходах."
              : "Нажмите на билет или жильё и укажите цену — здесь появятся суммы."}
          </p>
          {groups.map((group) => {
            const Icon = ICONS[group.key];
            return (
              <div className="cost-group" key={group.key}>
                <h3>
                  <Icon size={20} aria-hidden="true" />
                  <span>{group.title}</span>
                  <strong>
                    {group.sums.length ? formatSums(group.sums) : "—"}
                  </strong>
                </h3>
                <ul>
                  {group.events.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={(clicked) => {
                          opener.current = clicked.currentTarget;
                          setEditing(item.id);
                        }}
                      >
                        <span>
                          {item.title}
                          <small>{formatDate(item.date)}</small>
                        </span>
                        {item.price ? (
                          <strong>
                            {formatMoney(
                              item.price.amount,
                              item.price.currency,
                            )}
                          </strong>
                        ) : (
                          <span className="cost-missing">Указать цену</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      ) : (
        <p className="expenses-note">
          Добавьте в план билеты и жильё с ценой — здесь будет видно, сколько
          стоит каждая часть поездки.
        </p>
      )}
      {event ? (
        <PriceDialog
          key={event.id}
          event={event}
          currency={lastCurrency ?? usualCurrency(trip)}
          onSave={async (price) => {
            await onPrice(event.id, price);
            if (price) setLastCurrency(price.currency);
          }}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </section>
  );
}
