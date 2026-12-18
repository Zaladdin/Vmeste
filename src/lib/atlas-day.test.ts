import { describe, expect, it } from "vitest";
import { atlasDate, initialAtlasDay, relativeDayLabel } from "./atlas-day";
import { sampleTrip } from "./model";

describe("Atlas selected travel day", () => {
  const trip = {
    ...sampleTrip,
    startDate: "2027-05-10",
    endDate: "2027-05-15",
    timeZone: "Asia/Baku",
  };
  it("opens the current day during a trip using the trip timezone", () => {
    expect(initialAtlasDay(trip, new Date("2027-05-11T21:30:00Z"))).toBe(
      "2027-05-12",
    );
  });
  it("opens the first day before or after the trip", () => {
    expect(initialAtlasDay(trip, new Date("2027-05-01T00:00:00Z"))).toBe(
      "2027-05-10",
    );
    expect(initialAtlasDay(trip, new Date("2027-06-01T00:00:00Z"))).toBe(
      "2027-05-10",
    );
  });
  it("includes the last day at its local midnight", () => {
    expect(initialAtlasDay(trip, new Date("2027-05-14T20:00:00Z"))).toBe(
      "2027-05-15",
    );
  });
  it("does not choose the device date across the international date line", () => {
    expect(
      atlasDate("Pacific/Honolulu", new Date("2027-05-11T04:00:00Z")),
    ).toBe("2027-05-10");
  });
});

describe("relative day labels", () => {
  it("names today and tomorrow", () => {
    expect(relativeDayLabel("2027-05-12", "2027-05-12")).toBe("сегодня");
    expect(relativeDayLabel("2027-05-13", "2027-05-12")).toBe("завтра");
  });
  it("crosses month and year ends", () => {
    expect(relativeDayLabel("2027-06-01", "2027-05-31")).toBe("завтра");
    expect(relativeDayLabel("2028-01-01", "2027-12-31")).toBe("завтра");
  });
  it("leaves other days unnamed", () => {
    expect(relativeDayLabel("2027-05-11", "2027-05-12")).toBeUndefined();
    expect(relativeDayLabel("2027-05-14", "2027-05-12")).toBeUndefined();
    expect(relativeDayLabel("2027-05-12", "")).toBeUndefined();
  });
});
