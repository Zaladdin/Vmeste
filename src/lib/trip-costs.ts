/** What the trip costs: prices of tickets, stays and places in the plan. */
import {
  DEFAULT_CURRENCY,
  parseAmount,
  sumByCurrency,
  type Money,
} from "./expenses";
import { instantOf, type Trip, type TripEvent } from "./model";

export type CostGroupKey = "tickets" | "stays" | "places";
export interface CostGroup {
  key: CostGroupKey;
  title: string;
  /** In travel order. */
  events: TripEvent[];
  sums: Money[];
  /** How many of the events have no price yet. */
  missing: number;
}

const GROUP_OF: Record<TripEvent["kind"], CostGroupKey> = {
  flight: "tickets",
  transport: "tickets",
  stay: "stays",
  activity: "places",
};
const TITLES: Record<CostGroupKey, string> = {
  tickets: "Билеты",
  stays: "Проживание",
  places: "Места и прогулки",
};

const startOf = (event: TripEvent) =>
  instantOf(`${event.date}T${event.time}`, event.timeZone);
const pricesOf = (events: readonly TripEvent[]): Money[] =>
  events.flatMap((event) => event.price ?? []);

export function costGroup(trip: Trip, key: CostGroupKey): CostGroup {
  const events = trip.events
    .filter((event) => GROUP_OF[event.kind] === key)
    // Most places are free: only those with a price are listed.
    .filter((event) => key !== "places" || event.price)
    .sort((a, b) => startOf(a) - startOf(b));
  const prices = pricesOf(events);
  return {
    key,
    title: TITLES[key],
    events,
    sums: sumByCurrency(prices),
    missing: events.length - prices.length,
  };
}

export function tripCosts(trip: Trip): {
  groups: CostGroup[];
  total: Money[];
} {
  return {
    groups: (Object.keys(TITLES) as CostGroupKey[])
      .map((key) => costGroup(trip, key))
      .filter((group) => group.events.length),
    total: sumByCurrency(pricesOf(trip.events)),
  };
}

/** The currency to offer for a price: as in the last priced event or expense. */
export function usualCurrency(trip: Trip): string {
  return (
    pricesOf(trip.events).at(-1)?.currency ??
    trip.expenses?.at(-1)?.currency ??
    DEFAULT_CURRENCY
  );
}

/** Undefined when the price was left empty. Throws when it is not an amount. */
export function priceFromForm(form: FormData): Money | undefined {
  const raw = String(form.get("price") ?? "").trim();
  if (!raw) return undefined;
  const amount = parseAmount(raw);
  if (amount === null)
    throw new Error(
      "Укажите цену числом больше нуля, например 120,50, или оставьте поле пустым.",
    );
  return { amount, currency: String(form.get("currency")) };
}

export function withPrice(trip: Trip, eventId: string, price?: Money): Trip {
  return {
    ...trip,
    events: trip.events.map((event) => {
      if (event.id !== eventId) return event;
      const { price: _old, ...rest } = event;
      return price ? { ...rest, price } : rest;
    }),
  };
}
