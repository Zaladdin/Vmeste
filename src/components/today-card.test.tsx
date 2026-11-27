import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  instantOf,
  sampleTrip,
  type StoredDocument,
  type Trip,
} from "@/lib/model";
import { TodayCard } from "./today-card";

const zone = "Europe/Istanbul";
const trip: Trip = {
  ...sampleTrip,
  events: [
    {
      id: "flight",
      kind: "flight",
      title: "Баку → Стамбул",
      date: "2027-05-10",
      time: "08:00",
      timeZone: zone,
      endLocal: "2027-05-10T10:00",
      endTimeZone: zone,
      location: "Аэропорт Гейдар Алиев",
      details: "",
      memberIds: [],
    },
  ],
};
const ticket = {
  id: "ticket",
  tripId: trip.id,
  eventIds: ["flight"],
  name: "ticket.pdf",
  type: "application/pdf",
  size: 3,
  blob: new Blob(["pdf"]),
} as StoredDocument;

function render(now: string, documents: StoredDocument[] = []) {
  vi.useFakeTimers();
  vi.setSystemTime(instantOf(now, zone));
  return renderToStaticMarkup(
    <TodayCard
      trip={trip}
      documents={documents}
      onEvent={() => undefined}
      onOpenDocument={() => undefined}
    />,
  );
}

afterEach(() => vi.useRealTimers());

describe("Today card", () => {
  it("shows the flight in progress with time left and the ticket", () => {
    const html = render("2027-05-10T09:00", [ticket]);
    expect(html).toContain("Сейчас");
    expect(html).toContain("Баку → Стамбул");
    expect(html).toContain("ещё 1 ч");
    expect(html).toContain("Открыть билет");
    expect(html).toContain("is-now");
  });
  it("counts down to the first event before the trip", () => {
    const html = render("2027-05-06T08:00");
    expect(html).toContain("Начало поездки");
    expect(html).toContain("через 4 дн.");
    expect(html).not.toContain("Открыть билет");
    expect(html).toContain("Маршрут");
  });
  it("renders nothing after the trip", () => {
    expect(render("2027-05-20T08:00")).toBe("");
  });
});
