import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleTrip, type Trip } from "@/lib/model";
import { Expenses } from "./expenses";

const trip: Trip = {
  ...sampleTrip,
  members: [
    { id: "me", name: "Вы" },
    { id: "anna", name: "Анна" },
  ],
  expenses: [
    {
      id: "dinner",
      title: "Ужин",
      amount: 6000,
      currency: "TRY",
      paidBy: "me",
      splitAmong: ["me", "anna"],
      date: "2027-05-11",
    },
  ],
};
const render = (value: Trip) =>
  renderToStaticMarkup(
    <Expenses
      trip={value}
      me="me"
      onSave={async () => undefined}
      onEditMembers={() => undefined}
    />,
  );

describe("Expenses section", () => {
  it("shows totals, the expense and who owes whom", () => {
    const html = render(trip);
    expect(html).toContain("Ужин");
    expect(html).toContain("Всего:");
    expect(html).toContain("Кто кому должен");
    expect(html).toMatch(/Анна.*платит.*Вы/);
    expect(html).toContain("на всех");
  });
  it("shows an empty state without expenses", () => {
    expect(render({ ...trip, expenses: [] })).toContain("Расходов пока нет");
  });
  it("asks for participants when the trip has only one", () => {
    expect(
      render({ ...trip, members: [trip.members[0]], expenses: [] }),
    ).toContain("добавьте участников");
  });
});
