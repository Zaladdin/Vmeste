import { describe, expect, it } from "vitest";
import { zoneCity, zoneOffset, zoneOptions } from "./time-zones";

const winter = new Date("2026-12-18T12:00:00Z");
const summer = new Date("2027-07-01T12:00:00Z");

describe("time zone names", () => {
  it("names known zones by city in Russian", () => {
    expect(zoneCity("Europe/Rome")).toBe("Рим");
    expect(zoneCity("Asia/Baku")).toBe("Баку");
  });
  it("falls back to the last part of an unknown zone", () => {
    expect(zoneCity("America/Port_of_Spain")).toBe("Port of Spain");
    expect(zoneCity("UTC")).toBe("UTC");
  });
});

describe("time zone offsets", () => {
  it("follows daylight saving time", () => {
    expect(zoneOffset("Europe/Rome", winter)).toBe("UTC+1");
    expect(zoneOffset("Europe/Rome", summer)).toBe("UTC+2");
  });
  it("shows half hours and zero", () => {
    expect(zoneOffset("Asia/Kolkata", winter)).toBe("UTC+5:30");
    expect(zoneOffset("UTC", winter)).toBe("UTC");
  });
});

describe("time zone choices", () => {
  it("labels each zone with its city and offset, west to east", () => {
    const options = zoneOptions([], winter);
    const rome = options.find((option) => option.value === "Europe/Rome");
    expect(rome?.label).toBe("Рим (UTC+1)");
    const offsets = options.map((option) => option.minutes);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
  });
  it("keeps a zone in use that the list does not have", () => {
    const options = zoneOptions(
      ["America/Port_of_Spain", "Europe/Rome"],
      winter,
    );
    expect(options.filter((o) => o.value === "Europe/Rome")).toHaveLength(1);
    expect(
      options.find((o) => o.value === "America/Port_of_Spain")?.label,
    ).toBe("Port of Spain (UTC−4)");
  });
  it("ignores zones the browser does not know", () => {
    expect(
      zoneOptions(["Mars/Olympus"], winter).some(
        (option) => option.value === "Mars/Olympus",
      ),
    ).toBe(false);
  });
});
