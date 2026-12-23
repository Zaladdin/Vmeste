import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "@/lib/model";
import { withPrice } from "@/lib/trip-costs";
import { Accommodation, Tickets } from "./trip-sections";
import { TripCosts } from "./trip-costs";

const trip = withPrice(
  withPrice(sampleTrip, "flight-out", { amount: 20000, currency: "EUR" }),
  "hotel",
  { amount: 45000, currency: "EUR" },
);
const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const costs = (value: Trip) =>
  text(
    renderToStaticMarkup(
      <TripCosts trip={value} onPrice={async () => undefined} />,
    ),
  );
const noop = () => undefined;
const section = {
  documents: [],
  onEvent: noop,
  onAdd: noop,
  onUpload: noop,
  onAttach: noop,
  onOpenDocument: noop,
  onCosts: noop,
};

describe("costs on the screen", () => {
  it("shows tickets, stays and the total", () => {
    const shown = costs(trip);
    expect(shown).toContain("Всего: 650 €");
    expect(shown).toMatch(/Билеты\s+200 €/);
    expect(shown).toMatch(/Проживание\s+450 €/);
    expect(shown).toContain("Указать цену");
  });
  it("explains what to do without prices or bookings", () => {
    expect(costs(sampleTrip)).toContain("укажите цену");
    expect(costs({ ...sampleTrip, events: [] })).toContain("Добавьте в план");
  });
  it("shows the sum above tickets and stays and the price on a card", () => {
    const tickets = text(
      renderToStaticMarkup(<Tickets trip={trip} {...section} />),
    );
    expect(tickets).toMatch(/Всего: 200 €\s+· без цены: 2/);
    expect(tickets).toContain("Цена: 200 €");
    const stays = text(
      renderToStaticMarkup(<Accommodation trip={trip} {...section} />),
    );
    expect(stays).toContain("Всего: 450 €");
  });
});
