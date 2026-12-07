import { describe, expect, it } from "vitest";
import { matchNames, matchPeople, nameTokens } from "./person-match";

describe("nameTokens", () => {
  it("drops titles, dots, slashes and diacritics", () => {
    expect(nameTokens("MÜLLER/ANNA MRS")).toEqual(["muller", "anna"]);
    expect(nameTokens("Mehdi M. Mammadov")).toEqual(["mehdi", "m", "mammadov"]);
    expect(nameTokens("Пётр Семёнов")).toEqual(["петр", "семенов"]);
  });
});

describe("matchNames", () => {
  it("rates the same words in any order and case as high", () => {
    expect(matchNames("Mehdi Mammadov", "MAMMADOV/MEHDI MR")?.level).toBe(
      "high",
    );
  });

  it("rates initials and a missing middle name as medium", () => {
    expect(matchNames("Mehdi Mammadov", "M. Mammadov")?.level).toBe("medium");
    expect(matchNames("Mehdi M. Mammadov", "Mehdi Mammadov")?.level).toBe(
      "medium",
    );
    expect(matchNames("Mehdi Ali Mammadov", "Mehdi Mammadov")?.reasons).toEqual(
      ["В одной записи есть второе имя"],
    );
  });

  it("rates a one-letter spelling difference as medium", () => {
    expect(matchNames("John Smith", "Jon Smith")?.level).toBe("medium");
  });

  it("rates a single shared word as low", () => {
    expect(matchNames("Анна", "Анна Иванова")?.level).toBe("low");
  });

  it("does not suggest relatives who share only a surname", () => {
    expect(matchNames("Anna Ivanova", "Maria Ivanova")).toBeNull();
    expect(matchNames("A. Ivanova", "M. Ivanova")).toBeNull();
  });

  it("does not match on initials alone", () => {
    expect(matchNames("A. B.", "Anna Bell")).toBeNull();
  });
});

describe("matchPeople", () => {
  it("uses the best pair of known names", () => {
    expect(
      matchPeople({ names: ["Я", "Anna Ivanova"] }, { names: ["IVANOVA ANNA"] })
        ?.level,
    ).toBe("high");
  });

  it("raises a medium name match with a shared phone to high", () => {
    const result = matchPeople(
      { names: ["M. Mammadov"], phones: ["+994 50 123 45 67"] },
      { names: ["Mehdi Mammadov"], phones: ["050-123-45-67"] },
    );
    expect(result?.level).toBe("high");
    expect(result?.reasons).toContain("Совпадает телефон");
  });

  it("keeps a shared contact with different names low", () => {
    expect(
      matchPeople(
        { names: ["Anna Ivanova"], emails: ["family@example.com"] },
        { names: ["Maria Ivanova"], emails: ["FAMILY@example.com "] },
      ),
    ).toEqual({
      level: "low",
      reasons: ["Совпадает электронная почта", "Имена различаются"],
    });
  });

  it("ignores short phone fragments", () => {
    expect(
      matchPeople(
        { names: ["Anna Ivanova"], phones: ["123"] },
        { names: ["Maria Ivanova"], phones: ["123"] },
      ),
    ).toBeNull();
  });
});
