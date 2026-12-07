import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleTrip, type Trip } from "@/lib/model";
import {
  EMPTY_DIRECTORY,
  mergeProfiles,
  reconcileDirectory,
} from "@/lib/people-directory";
import { PersonProfileView } from "./person-profile";

const first: Trip = {
  ...sampleTrip,
  id: "first",
  title: "Стамбул",
  members: [{ id: "me", name: "Mehdi Mammadov" }],
  events: sampleTrip.events.map((e) => ({
    ...e,
    memberIds: e.memberIds.length ? ["me"] : [],
  })),
};
const second: Trip = {
  ...sampleTrip,
  id: "second",
  title: "Берлин",
  startDate: "2027-05-15",
  endDate: "2027-05-20",
  members: [{ id: "m", name: "M. Mammadov" }],
  events: [
    {
      ...sampleTrip.events[0],
      id: "berlin",
      title: "Анкара → Берлин",
      date: "2027-05-16",
      memberIds: ["m"],
    },
  ],
};

function render() {
  let n = 0;
  const trips = [first, second];
  const base = reconcileDirectory(
    EMPTY_DIRECTORY,
    trips,
    1,
    () => `p${++n}`,
  ).directory;
  const directory = mergeProfiles(base, "p1", ["p2"], 2, "m1");
  return renderToStaticMarkup(
    <PersonProfileView
      snapshot={{ directory, trips, documentNames: [] }}
      profile={directory.people[0]}
      busy={false}
      onChange={async () => true}
      onBack={() => undefined}
      onOpenTrip={() => undefined}
    />,
  );
}

describe("PersonProfileView", () => {
  it("shows one route across both trips with a gap warning", () => {
    const html = render();
    expect(html).toContain("Mehdi Mammadov");
    expect(html).toContain("Также: M. Mammadov");
    expect(html).toMatch(/Баку.*Стамбул.*разрыв.*Анкара.*Берлин/s);
    expect(html).toContain("Разрыв маршрута: прибытие в Баку");
  });

  it("offers undo for the merge and separating each trip record", () => {
    const html = render();
    expect(html).toContain("История объединений");
    expect(html).toContain("Отменить");
    expect(html.match(/Это другой человек/g)).toHaveLength(2);
  });
});
