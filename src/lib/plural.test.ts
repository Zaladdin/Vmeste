import { describe, expect, it } from "vitest";
import { countOf } from "./plural";

const events = { one: "событие", few: "события", many: "событий" };

describe("Russian counts", () => {
  it("agrees the word with the number", () => {
    expect(countOf(1, events)).toBe("1 событие");
    expect(countOf(3, events)).toBe("3 события");
    expect(countOf(5, events)).toBe("5 событий");
    expect(countOf(11, events)).toBe("11 событий");
    expect(countOf(21, events)).toBe("21 событие");
    expect(countOf(0, events)).toBe("0 событий");
  });
});
