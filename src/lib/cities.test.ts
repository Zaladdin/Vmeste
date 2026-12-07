import { describe, expect, it } from "vitest";
import {
  EMPTY_CITY_DIRECTORY,
  cityInText,
  createCityResolver,
  joinCities,
  parseCityDirectory,
  separateCity,
} from "./cities";

const resolver = (dir = EMPTY_CITY_DIRECTORY) => createCityResolver(dir);

describe("createCityResolver", () => {
  it("treats built-in spellings and airport codes as one city", () => {
    const r = resolver();
    const keys = [
      "Munich",
      "München",
      "MUENCHEN",
      "Мюнхен",
      "MUC",
      "Munich (MUC)",
    ].map((name) => r.resolve(name)?.key);
    expect(new Set(keys).size).toBe(1);
    expect(r.resolve("munich")?.name).toBe("Мюнхен");
    expect(r.resolve("İstanbul")?.key).toBe(r.resolve("Стамбул")?.key);
    expect(r.resolve("Абу Даби")?.key).toBe(r.resolve("Abu-Dhabi")?.key);
  });
  it("keeps unknown cities by their spelling, ignoring case and accents", () => {
    const r = resolver();
    expect(r.resolve("Šeki")).toEqual({ key: "name:seki", name: "Šeki" });
    expect(r.resolve("SEKI")?.key).toBe("name:seki");
    expect(r.resolve("  ")).toBeNull();
    expect(r.resolve("xyz")?.key).toBe("name:xyz");
  });
});

describe("joinCities", () => {
  const ids = () => "g1";
  it("joins spellings the user confirmed and pulls built-in codes along", () => {
    const dir = joinCities(
      EMPTY_CITY_DIRECTORY,
      ["Шеки", "Sheki"],
      "Шеки",
      1,
      ids,
    );
    const r = resolver(dir);
    expect(r.resolve("sheki")).toEqual({ key: "user:g1", name: "Шеки" });
    const munich = joinCities(
      dir,
      ["Мюнхен", "Minga"],
      "Мюнхен",
      2,
      () => "g2",
    );
    const m = resolver(munich);
    expect(m.resolve("MUC")?.key).toBe("user:g2");
    expect(m.resolve("Minga")?.key).toBe("user:g2");
  });
  it("merges joins that share a spelling and can be undone", () => {
    let dir = joinCities(
      EMPTY_CITY_DIRECTORY,
      ["A-town", "Atown"],
      "A-town",
      1,
      ids,
    );
    dir = joinCities(dir, ["Atown", "Ay Town"], "Ay Town", 2, () => "other");
    expect(dir.groups).toHaveLength(1);
    expect(dir.groups[0]).toMatchObject({ id: "g1", name: "Ay Town" });
    expect(resolver(dir).resolve("A-town")?.key).toBe("user:g1");
    expect(separateCity(dir, "g1").groups).toEqual([]);
  });
  it("ignores a join of one spelling and malformed storage", () => {
    expect(joinCities(EMPTY_CITY_DIRECTORY, ["Baku", "baku"], "Baku", 1)).toBe(
      EMPTY_CITY_DIRECTORY,
    );
    expect(parseCityDirectory({ version: 2 })).toEqual(EMPTY_CITY_DIRECTORY);
  });
});

describe("cityInText", () => {
  it("finds a whole-word city in an address, longest spelling first", () => {
    const r = resolver();
    expect(
      cityInText("Hotel Adlon, Unter den Linden 77, Berlin", r)?.name,
    ).toBe("Берлин");
    expect(cityInText("ул. Низами 10, Баку", r)?.name).toBe("Баку");
    expect(cityInText("Frankfurt am Main, Hbf", r)?.name).toBe("Франкфурт");
    expect(cityInText("Berliner Strasse 5", r)).toBeNull();
    expect(cityInText("Terminal MUC 2", r)).toBeNull();
    expect(cityInText("Old town, Šeki", r, ["Šeki"])?.key).toBe("name:seki");
  });
});
