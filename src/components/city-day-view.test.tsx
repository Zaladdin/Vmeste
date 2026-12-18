import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "@/lib/model";
import { EMPTY_CITY_DIRECTORY, createCityResolver } from "@/lib/cities";
import {
  buildCityIndex,
  cityDay,
  directoryPersonOf,
  listCities,
} from "@/lib/city-overview";
import { CityDayView } from "./city-day-view";

const trip: Trip = {
  ...sampleTrip,
  id: "t",
  title: "Стамбул",
  startDate: "2026-12-01",
  endDate: "2026-12-05",
  members: [{ id: "m", name: "SMITH/JOHN MR" }],
  events: [
    {
      id: "f",
      kind: "flight",
      title: "Baku → Istanbul (IST)",
      date: "2026-12-02",
      time: "08:00",
      timeZone: "Asia/Baku",
      endLocal: "2026-12-02T09:15",
      endTimeZone: "Europe/Istanbul",
      location: "",
      details: "",
      memberIds: ["m"],
    },
    {
      id: "h",
      kind: "stay",
      title: "Pera Palace",
      date: "2026-12-02",
      time: "14:00",
      timeZone: "Europe/Istanbul",
      endLocal: "2026-12-05T12:00",
      endTimeZone: "Europe/Istanbul",
      location: "Meşrutiyet Cd. 52, İstanbul",
      details: "",
      memberIds: ["m"],
    },
  ],
};

describe("CityDayView", () => {
  it("renders arrivals in local time with the profile name and the hotel", () => {
    const personOf = directoryPersonOf(
      {
        version: 1,
        revision: 1,
        people: [
          {
            id: "p",
            name: "John Smith",
            aliases: [],
            emails: [],
            phones: [],
            notes: "",
            links: [{ tripId: "t", memberId: "m" }],
            mergedIds: [],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        separate: [],
        deferred: [],
        history: [],
      },
      [trip],
    );
    const index = buildCityIndex(
      [trip],
      createCityResolver(EMPTY_CITY_DIRECTORY),
      personOf,
    );
    const city = listCities(index).find((c) => c.city.name === "Стамбул")!;
    const html = renderToStaticMarkup(
      <CityDayView
        day={cityDay(index, city.city.key, "2026-12-02")}
        onOpenTrip={() => undefined}
      />,
    );
    expect(html).toContain("09:15");
    expect(html).toContain("из Баку");
    expect(html).toContain("John Smith");
    expect(html).toContain("Pera Palace");
    expect(html).toContain(">Стамбул</small>");
  });
});
