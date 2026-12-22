import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleTrip } from "@/lib/model";
import type { PlanProblem } from "@/lib/plan-updates";
import { PlanUpdates } from "./plan-updates";

const noop = () => undefined;
const room = { trip: sampleTrip } as PlanProblem["room"];
const html = (changes: string[], problem?: PlanProblem, own = false) =>
  renderToStaticMarkup(
    <PlanUpdates
      changes={changes}
      problem={problem}
      own={own}
      busy={false}
      onSeen={noop}
      onTake={noop}
      onKeep={noop}
      onInvite={noop}
      onRooms={noop}
    />,
  );

describe("the notice above the plan", () => {
  it("is absent when there is nothing to say", () => {
    expect(html([])).toBe("");
  });
  it("lists the changes and folds a long tail", () => {
    const text = html(["а1", "а2", "а3", "а4", "а5", "а6"]);
    expect(text).toContain("Организатор изменил план");
    expect(text).toContain("Ещё 2 изменения");
    expect(text).toContain("Понятно");
  });
  it("offers a choice when the copies differ", () => {
    const text = html([], { kind: "differs", room });
    expect(text).toContain("Взять план организатора");
    expect(text).toContain("Оставить мой");
  });
  it("tells the organizer that friends did not get the changes", () => {
    const failed = {
      kind: "failed",
      room,
      message: "Слишком большой.",
    } as const;
    expect(html([], failed, true)).toContain("не отправлены друзьям");
    expect(html([], failed)).not.toContain("не отправлены друзьям");
  });
});
