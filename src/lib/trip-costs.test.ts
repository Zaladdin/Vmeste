import { describe, expect, it } from "vitest";
import {
  exportTrip,
  importTrip,
  parseTrip,
  sampleTrip,
  type Trip,
} from "./model";
import {
  costGroup,
  priceFromForm,
  tripCosts,
  usualCurrency,
  withPrice,
} from "./trip-costs";

const eur = (amount: number) => ({ amount, currency: "EUR" });
const priced = (prices: Record<string, { amount: number; currency: string }>) =>
  Object.entries(prices).reduce<Trip>(
    (trip, [id, price]) => withPrice(trip, id, price),
    sampleTrip,
  );
const form = (price: string) => {
  const data = new FormData();
  data.set("price", price);
  data.set("currency", "TRY");
  return data;
};

describe("what the trip costs", () => {
  it("adds up tickets and stays separately", () => {
    const { groups, total } = tripCosts(
      priced({
        "flight-out": eur(20000),
        ferry: eur(1050),
        hotel: eur(45000),
        galata: eur(3000),
      }),
    );
    expect(groups.map((g) => [g.title, g.sums, g.missing])).toEqual([
      ["Билеты", [eur(21050)], 1],
      ["Проживание", [eur(45000)], 0],
      ["Места и прогулки", [eur(3000)], 0],
    ]);
    expect(total).toEqual([eur(69050)]);
  });
  it("never mixes currencies", () => {
    const trip = priced({
      "flight-out": eur(20000),
      "flight-home": { amount: 30000, currency: "AZN" },
    });
    expect(costGroup(trip, "tickets").sums).toEqual([
      { amount: 30000, currency: "AZN" },
      eur(20000),
    ]);
  });
  it("lists bookings without a price but not free places", () => {
    const { groups, total } = tripCosts(sampleTrip);
    expect(groups.map((g) => [g.key, g.missing])).toEqual([
      ["tickets", 3],
      ["stays", 1],
    ]);
    expect(total).toEqual([]);
  });
  it("sets, replaces and removes a price without touching the trip", () => {
    const trip = withPrice(sampleTrip, "hotel", eur(100));
    expect(sampleTrip.events[1].price).toBeUndefined();
    expect(withPrice(trip, "hotel", eur(5)).events[1].price).toEqual(eur(5));
    expect(withPrice(trip, "hotel")).toEqual(sampleTrip);
  });
  it("offers the currency used last", () => {
    expect(usualCurrency(sampleTrip)).toBe("EUR");
    const price = { amount: 1, currency: "AZN" };
    expect(usualCurrency(withPrice(sampleTrip, "hotel", price))).toBe("AZN");
  });
  it("reads the price from a form", () => {
    expect(priceFromForm(form("1 250,50"))).toEqual({
      amount: 125050,
      currency: "TRY",
    });
    expect(priceFromForm(form("  "))).toBeUndefined();
    for (const bad of ["0", "дорого", "-5", "1,234"])
      expect(() => priceFromForm(form(bad))).toThrow("Укажите цену");
  });
  it("keeps prices in copies and refuses broken ones", () => {
    const trip = withPrice(sampleTrip, "hotel", eur(100));
    expect(importTrip(exportTrip(trip)).events[1].price).toEqual(eur(100));
    expect(() => parseTrip(withPrice(sampleTrip, "hotel", eur(1.5)))).toThrow();
  });
});
