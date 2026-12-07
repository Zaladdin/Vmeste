import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConflictItem, StayItem, TravelItem } from "./group-overview-view";

const city = (name: string) => ({ key: `name:${name}`, name });

describe("group overview items", () => {
  it("shows a shared departure with everyone on it", () => {
    const html = renderToStaticMarkup(
      <ul>
        <TravelItem
          group={{
            key: "k",
            from: city("Баку"),
            to: city("Мюнхен"),
            departAt: 0,
            departDay: "2026-12-10",
            departTime: "07:00",
            departZone: "Asia/Baku",
            arriveTime: "10:30",
            arriveZone: "Europe/Berlin",
            titles: ["Баку → Munich"],
            tripIds: ["t"],
            people: [
              { key: "a", name: "Aysel" },
              { key: "b", name: "Bahruz" },
            ],
          }}
        />
      </ul>,
    );
    expect(html).toContain("Баку → Мюнхен");
    expect(html).toContain("Aysel, Bahruz");
    expect(html).toContain("прибытие 10:30 Europe/Berlin");
  });
  it("lists hotel guests with their nights and labels conflicts", () => {
    const stay = renderToStaticMarkup(
      <ul>
        <StayItem
          group={{
            key: "h",
            title: "Bayerischer Hof",
            location: "Promenadeplatz 2",
            city: city("Мюнхен"),
            together: true,
            tripIds: ["t"],
            guests: [
              {
                person: { key: "a", name: "Aysel" },
                firstDay: "2026-12-10",
                lastDay: "2026-12-13",
              },
            ],
          }}
        />
      </ul>,
    );
    expect(stay).toContain("Aysel: 10 дек.");
    const conflict = renderToStaticMarkup(
      <ul>
        <ConflictItem
          conflict={{
            kind: "other-city",
            person: { key: "a", name: "Aysel" },
            message: "«Экскурсия» в городе Берлин",
            day: "2026-12-11",
            eventIds: ["e"],
            tripIds: ["t"],
          }}
          onOpenTrip={() => undefined}
        />
      </ul>,
    );
    expect(conflict).toContain("Aysel · Другой город");
  });
});
