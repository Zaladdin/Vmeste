import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import { planChanges } from "./plan-changes";

const changed = (id: string, patch: object): Trip => ({
  ...sampleTrip,
  events: sampleTrip.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
});

describe("what the organizer changed", () => {
  it("says nothing about the same plan in another order", () => {
    const events = [...sampleTrip.events].reverse();
    expect(planChanges(sampleTrip, { ...sampleTrip, events })).toEqual([]);
  });
  it("names the old and the new time", () => {
    expect(planChanges(sampleTrip, changed("walk", { time: "19:30" }))).toEqual(
      ["«Прогулка по Каракёю», 10 мая: 18:00 → 19:30"],
    );
  });
  it("lists added and removed events and people", () => {
    const after: Trip = {
      ...sampleTrip,
      members: [...sampleTrip.members, { id: "p", name: "Пётр" }],
      events: [
        ...sampleTrip.events.filter((event) => event.id !== "walk"),
        { ...sampleTrip.events[2], id: "new", title: "Ужин" },
      ],
    };
    expect(planChanges(sampleTrip, after)).toEqual([
      "Добавлено: «Ужин», 10 мая, 18:00",
      "Убрано: «Прогулка по Каракёю», 10 мая, 18:00",
      "Новый участник: Пётр",
    ]);
  });
  it("says when a removed event stays in the friend's plan", () => {
    const after = { ...sampleTrip, events: sampleTrip.events.slice(1) };
    expect(planChanges(sampleTrip, after, sampleTrip)).toEqual([
      "Организатор убрал «Баку → Стамбул», но у вас оно осталось с вашими правками",
    ]);
  });
  it("shows the year and the zones when only they changed", () => {
    const next = {
      ...sampleTrip,
      startDate: "2028-05-10",
      endDate: "2028-05-15",
      timeZone: "Asia/Baku",
      events: [],
    };
    const lines = planChanges({ ...sampleTrip, events: [] }, next);
    expect(lines[0]).toMatch(/2027.*2028/);
    expect(lines[1]).toBe("Изменился часовой пояс поездки");
    expect(
      planChanges(sampleTrip, changed("hotel", { endTimeZone: "Asia/Baku" })),
    ).toEqual(["«Заселение в отель»: изменился часовой пояс окончания"]);
  });
  it("shows the organizer's new note, shortened", () => {
    const [line] = planChanges(
      sampleTrip,
      changed("walk", { details: `Выход 12. ${"а".repeat(400)}` }),
    );
    expect(line).toContain("заметка: Выход 12.");
    expect(line.length).toBeLessThan(220);
  });
  it("names a new, changed and removed price", () => {
    const priced = (amount: number) =>
      changed("hotel", { price: { amount, currency: "EUR" } });
    const line = (before: Trip, after: Trip) =>
      planChanges(before, after).join().replace(/\s/gu, " ");
    expect(line(sampleTrip, priced(45000))).toBe(
      "«Заселение в отель», цена: не указана → 450 €",
    );
    expect(line(priced(45000), priced(50000))).toContain("450 € → 500 €");
    expect(line(priced(45000), sampleTrip)).toContain("450 € → не указана");
  });
});
