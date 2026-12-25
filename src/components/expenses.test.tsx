import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleTrip, type Trip } from "@/lib/model";
import {
  bookRows,
  EMPTY_BOOK,
  queueSave,
  refuseChange,
  type ExpenseBook,
} from "@/lib/expense-book";
import { Expenses } from "./expenses";
import type { SharedExpenses, SharedStatus } from "./use-shared-expenses";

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
const friend = "22222222-2222-4222-8222-222222222222";
const sharing = (
  status: SharedStatus = "none",
  book: ExpenseBook = EMPTY_BOOK,
): SharedExpenses => ({
  status,
  book,
  known: true,
  closed: [],
  change: async () => book,
  forgetClosed: async () => undefined,
});
const taxi: ExpenseBook = {
  ...EMPTY_BOOK,
  version: 1,
  items: [
    {
      expense: { ...trip.expenses![0], id: "taxi", title: "Такси" },
      people: { me: "Организатор", anna: "Анна" },
      created_by: "11111111-1111-4111-8111-111111111111",
      author: "Оля",
      revision: 1,
    },
  ],
};
const render = (value: Trip, shared = sharing()) =>
  renderToStaticMarkup(
    <Expenses
      trip={value}
      me="me"
      userId={friend}
      shared={shared}
      onKeepShared={async () => undefined}
      onMe={() => undefined}
      onInvite={() => undefined}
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
  it("offers friends while the expenses are the person's own", () => {
    expect(render(trip)).toContain("пригласите друзей");
  });
  it("keeps one's own expenses apart from the shared ones", () => {
    const html = render(trip, sharing("ready", taxi));
    expect(html).toContain("видят и добавляют все участники");
    expect(html.indexOf("Такси")).toBeLessThan(html.indexOf("Только у вас"));
    expect(html.indexOf("Только у вас")).toBeLessThan(html.indexOf("Ужин"));
    expect(html).toContain("Сделать общими");
  });
  it("lets a reader see somebody else's expense but not open it", () => {
    const html = render({ ...trip, expenses: [] }, sharing("ready", taxi));
    expect(html).toContain("expense-readonly");
    expect(html).toContain("Добавил(а) Оля");
    const manager = sharing("ready", { ...taxi, manager: true });
    expect(render({ ...trip, expenses: [] }, manager)).not.toContain(
      "expense-readonly",
    );
  });
  it("explains what was not sent and offers a decision", () => {
    const changed = { ...taxi.items[0].expense, amount: 100 };
    const queued = queueSave(taxi, changed);
    const book = refuseChange(queued, queued.pending[0], "conflict");
    const html = render(trip, sharing("ready", book));
    expect(html).toContain("Не отправлено: Такси");
    expect(html).toContain("Отправить мой вариант");
    expect(html).toContain("Оставить как у всех");
  });
  it("offers to keep the expenses of a closed room", () => {
    const html = render(trip, {
      ...sharing(),
      closed: bookRows({ ...taxi, gone: true }),
    });
    expect(html).toContain("Из закрытой комнаты · 1 расход");
    expect(html).toContain("Сохранить эти расходы у себя");
  });
  it("asks for participants when the trip has only one", () => {
    expect(
      render({ ...trip, members: [trip.members[0]], expenses: [] }),
    ).toContain("добавьте участников");
  });
});
