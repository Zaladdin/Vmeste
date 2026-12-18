import { describe, expect, it } from "vitest";
import { documentCategory, filterDocuments } from "./document-filter";
import {
  sampleTrip,
  type StoredDocument,
  type Trip,
  type TripEvent,
} from "./model";

const event = (
  id: string,
  kind: TripEvent["kind"],
  title: string,
): TripEvent => ({
  id,
  kind,
  title,
  date: sampleTrip.startDate,
  time: "10:00",
  timeZone: sampleTrip.timeZone,
  location: "",
  details: "",
  memberIds: [],
});
const trip: Trip = {
  ...sampleTrip,
  events: [
    event("flight", "flight", "Баку → Рим"),
    event("train", "transport", "Рим → Флоренция"),
    event("hotel", "stay", "Hotel Artemide"),
    event("museum", "activity", "Колизей"),
  ],
};
const doc = (
  id: string,
  name: string,
  eventIds: string[] = [],
): StoredDocument => ({
  id,
  tripId: trip.id,
  name,
  type: "application/pdf",
  size: 1000,
  blob: new Blob([]),
  ...(eventIds.length ? { eventIds } : {}),
});
const ticket = doc("1", "boarding-pass.pdf", ["flight"]);
const train = doc("2", "trenitalia.pdf", ["train"]);
const booking = doc("3", "artemide.pdf", ["hotel"]);
const passport = doc("4", "Паспорт Анны.jpg");
const museum = doc("5", "colosseo.pdf", ["museum"]);
const all = [ticket, train, booking, passport, museum];

describe("document category", () => {
  it("files flights and transfers as tickets, stays as bookings", () => {
    expect(documentCategory(ticket, trip)).toBe("tickets");
    expect(documentCategory(train, trip)).toBe("tickets");
    expect(documentCategory(booking, trip)).toBe("stays");
  });
  it("files everything else as other", () => {
    expect(documentCategory(passport, trip)).toBe("other");
    expect(documentCategory(museum, trip)).toBe("other");
  });
  it("also reads the older single event link", () => {
    expect(documentCategory({ ...passport, eventId: "hotel" }, trip)).toBe(
      "stays",
    );
  });
});

describe("filter documents", () => {
  it("keeps everything without a query or category", () => {
    expect(filterDocuments(all, trip, { query: "", category: "all" })).toEqual(
      all,
    );
  });
  it("filters by category", () => {
    expect(
      filterDocuments(all, trip, { query: "", category: "tickets" }),
    ).toEqual([ticket, train]);
  });
  it("finds by file name or linked event, ignoring case and spaces", () => {
    expect(
      filterDocuments(all, trip, { query: "  паспорт ", category: "all" }),
    ).toEqual([passport]);
    expect(
      filterDocuments(all, trip, { query: "artemide", category: "all" }),
    ).toEqual([booking]);
    expect(
      filterDocuments(all, trip, { query: "флоренция", category: "all" }),
    ).toEqual([train]);
  });
  it("combines the query with the category", () => {
    expect(
      filterDocuments(all, trip, { query: "рим", category: "stays" }),
    ).toEqual([]);
  });
});
