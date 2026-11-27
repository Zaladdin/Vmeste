import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleTrip, type Trip } from "@/lib/model";
import { MineFilter } from "./mine-filter";

const trip: Trip = {
  ...sampleTrip,
  members: [
    { id: "me", name: "Вы" },
    { id: "anna", name: "Анна" },
  ],
};
const render = (props: Partial<Parameters<typeof MineFilter>[0]>) =>
  renderToStaticMarkup(
    <MineFilter
      trip={trip}
      active={false}
      onToggle={() => undefined}
      onPick={() => undefined}
      {...props}
    />,
  );

describe("Only mine filter", () => {
  it("is hidden for a trip with one participant", () => {
    expect(render({ trip: { ...trip, members: [trip.members[0]] } })).toBe("");
  });
  it("shows who I am and the pressed state", () => {
    const html = render({ memberId: "anna", active: true });
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Вы: Анна");
  });
  it("does not claim a person before one is chosen", () => {
    const html = render({});
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain("Вы: ");
  });
});
