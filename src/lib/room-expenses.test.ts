import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookProblems,
  bookRows,
  canChange,
  discardChange,
  keepExpenses,
  keptRows,
  movePerson,
  parseBook,
  queueDelete,
  queueSave,
  retryChange,
  type ExpenseBook,
  type ServerExpense,
} from "./expense-book";
import { repayment, settleUp, totals, type Expense } from "./expenses";
import { sampleTrip } from "./model";
import { syncExpenses } from "./room-expenses";
import { createAccountStorage } from "./storage";

/** The rules of supabase/migrations/202612220001_room_expenses.sql. */
const server = vi.hoisted(() => ({
  items: new Map<string, ServerExpense>(),
  version: 0,
  people: new Set(["me", "anna"]),
  offline: false,
  /** The change is stored but the answer does not arrive. */
  loseAnswer: false,
  missing: false,
  room: true,
}));
vi.mock("./room-client", async (original) => {
  const real = await original<typeof import("./room-client")>();
  const fail = (code: import("./room-client").RoomErrorCode): never => {
    throw new real.RoomClientError(code);
  };
  return {
    ...real,
    roomRpc: async (
      user: string,
      name: string,
      args: Record<string, unknown>,
    ) => {
      if (server.offline) fail("ROOM_UNAVAILABLE");
      if (server.missing) fail("ROOM_NOT_READY");
      if (!server.room) fail("ROOM_NOT_FOUND");
      const answer = <T>(value: T): T =>
        server.loseAnswer ? fail("ROOM_UNAVAILABLE") : value;
      if (name === "list_trip_room_expenses")
        return {
          version: server.version,
          manager: user === organizer,
          members: 2,
          expenses:
            server.version && server.version === args.p_version
              ? null
              : [...server.items.values()],
        };
      const expense = args.p_expense as Expense | undefined;
      const id = expense?.id ?? (args.p_id as string);
      const existing = server.items.get(id);
      const same =
        JSON.stringify(existing?.expense) === JSON.stringify(expense);
      if (existing && expense && same) return answer(existing);
      if (existing) {
        if (existing.created_by !== user && user !== organizer)
          fail("ROOM_EXPENSE_FORBIDDEN");
        const fresh =
          args.p_expected_revision === 0 &&
          existing.created_by === user &&
          existing.revision === 1;
        if (existing.revision !== args.p_expected_revision && !fresh)
          fail("ROOM_CONFLICT");
      } else if (!expense) return answer(null);
      else if (args.p_expected_revision !== 0) fail("ROOM_CONFLICT");
      if (expense && !server.people.has(expense.paidBy))
        fail("ROOM_INVALID_EXPENSE");
      server.version++;
      if (!expense) {
        server.items.delete(id);
        return answer(null);
      }
      const saved: ServerExpense = {
        expense,
        people: { me: "Организатор", anna: "Анна" },
        created_by: existing?.created_by ?? user,
        author: null,
        revision: (existing?.revision ?? 0) + 1,
      };
      server.items.set(id, saved);
      return answer(saved);
    },
  };
});

const organizer = "11111111-1111-4111-8111-111111111111";
const friend = "22222222-2222-4222-8222-222222222222";
const roomId = "44444444-4444-4444-8444-444444444444";
const dinner: Expense = {
  id: "dinner",
  title: "Ужин",
  amount: 6000,
  currency: "TRY",
  paidBy: "me",
  splitAmong: ["me", "anna"],
  date: "2027-05-11",
};

function device(userId: string) {
  const storage = createAccountStorage(crypto.randomUUID());
  const update = (change: (book: ExpenseBook) => ExpenseBook) =>
    storage.updateExpenseBook(roomId, change);
  return {
    update,
    sync: () => syncExpenses(userId, roomId, update),
    book: () => storage.getExpenseBook(roomId),
    amounts: async () =>
      bookRows(await storage.getExpenseBook(roomId)).map(
        (row) => row.expense.amount,
      ),
  };
}

beforeEach(() => {
  Object.assign(server, {
    items: new Map(),
    version: 0,
    people: new Set(["me", "anna"]),
    offline: false,
    loseAnswer: false,
    missing: false,
    room: true,
  });
});

describe("shared expenses", () => {
  it("reach the friend, and a friend's own expense reaches the organizer", async () => {
    const [anna, me] = [device(friend), device(organizer)];
    await me.update((book) => queueSave(book, dinner));
    await me.sync();
    await anna.sync();
    await anna.update((book) =>
      queueSave(book, { ...dinner, id: "taxi", amount: 900, paidBy: "anna" }),
    );
    await anna.sync();
    await me.sync();
    expect((await me.amounts()).sort()).toEqual([6000, 900]);
    expect(await anna.amounts()).toEqual(await me.amounts());
  });
  it("entered without a connection are shown at once and sent later", async () => {
    const me = device(organizer);
    server.offline = true;
    await me.update((book) => queueSave(book, dinner));
    await expect(me.sync()).rejects.toThrow();
    expect(bookRows(await me.book())[0].waiting).toBe(true);
    expect(server.items.size).toBe(0);
    server.offline = false;
    await me.sync();
    expect(bookRows(await me.book())[0].waiting).toBe(false);
    expect(server.items.size).toBe(1);
  });
  it("are not doubled when the server's answer is lost", async () => {
    const me = device(organizer);
    await me.update((book) => queueSave(book, dinner));
    server.loseAnswer = true;
    await expect(me.sync()).rejects.toThrow();
    server.loseAnswer = false;
    // Corrected before anyone knew the first version had been saved.
    await me.update((book) => queueSave(book, { ...dinner, amount: 6500 }));
    await me.sync();
    expect(await me.amounts()).toEqual([6500]);
    expect(bookProblems(await me.book())).toEqual([]);
    expect(server.items.get("dinner")?.expense.amount).toBe(6500);
  });
  it("keep an edit made while the previous one was being sent", async () => {
    const me = device(organizer);
    await me.update((book) => queueSave(book, dinner));
    const sending = me.sync();
    await me.update((book) => queueSave(book, { ...dinner, amount: 7000 }));
    await sending;
    await me.sync();
    expect(server.items.get("dinner")?.expense.amount).toBe(7000);
    expect((await me.book()).pending).toEqual([]);
  });
});

describe("when two people change one expense", () => {
  async function conflict() {
    const [phone, laptop] = [device(organizer), device(organizer)];
    await phone.update((book) => queueSave(book, dinner));
    await phone.sync();
    await laptop.sync();
    await phone.update((book) => queueSave(book, { ...dinner, amount: 6100 }));
    await laptop.update((book) => queueSave(book, { ...dinner, amount: 6200 }));
    await phone.sync();
    await laptop.sync();
    return laptop;
  }
  it("shows the saved version and keeps the refused one to decide", async () => {
    const laptop = await conflict();
    expect(await laptop.amounts()).toEqual([6100]);
    const [refused] = bookProblems(await laptop.book());
    expect(refused).toMatchObject({
      problem: "conflict",
      expense: { amount: 6200 },
    });
    await laptop.sync();
    expect(server.items.get("dinner")?.expense.amount).toBe(6100);
  });
  it("sends the refused version when asked to", async () => {
    const laptop = await conflict();
    await laptop.update((book) => retryChange(book, "dinner"));
    await laptop.sync();
    expect(server.items.get("dinner")?.expense.amount).toBe(6200);
  });
  it("forgets it when the saved version is fine", async () => {
    const laptop = await conflict();
    const book = await laptop.update((b) => discardChange(b, "dinner"));
    expect(book.pending).toEqual([]);
  });
  it("lets only the author and managers change it", async () => {
    const [anna, me] = [device(friend), device(organizer)];
    await me.update((book) => queueSave(book, dinner));
    await me.sync();
    await anna.sync();
    const book = await anna.book();
    const [row] = bookRows(book);
    expect(canChange(row, book, friend)).toBe(false);
    expect(canChange(row, await me.book(), organizer)).toBe(true);
    await anna.update((b) => queueDelete(b, "dinner"));
    await anna.sync();
    // Refused: the expense is still there for everybody, also on this phone.
    expect(await anna.amounts()).toEqual([6000]);
    expect(bookProblems(await anna.book())[0].problem).toBe("forbidden");
  });
});

describe("a form that stays open while others change the list", () => {
  async function opened() {
    const [phone, other] = [device(organizer), device(organizer)];
    await phone.update((book) => queueSave(book, dinner));
    await phone.sync();
    await other.sync();
    const [seen] = bookRows(await phone.book());
    return { phone, other, seen };
  }
  it("does not overwrite a change it has not shown", async () => {
    const { phone, other, seen } = await opened();
    await other.update((book) => queueSave(book, { ...dinner, amount: 7000 }));
    await other.sync();
    await phone.sync();
    const mine = { ...dinner, title: "Ужин у моря" };
    await phone.update((book) => queueSave(book, mine, seen));
    await phone.sync();
    expect(server.items.get("dinner")?.expense.amount).toBe(7000);
    expect(bookProblems(await phone.book())[0].problem).toBe("conflict");
  });
  it("does not bring back a deleted expense unless asked to", async () => {
    const { phone, other, seen } = await opened();
    await other.update((book) => queueDelete(book, "dinner"));
    await other.sync();
    await phone.sync();
    await phone.update((book) => queueSave(book, dinner, seen));
    await phone.sync();
    expect(server.items.size).toBe(0);
    await phone.update((book) => retryChange(book, "dinner"));
    await phone.sync();
    expect(
      [...server.items.values()].map((item) => item.expense.title),
    ).toEqual(["Ужин"]);
  });
});

describe("special cases", () => {
  it("never stores an entry it could not read back", async () => {
    const me = device(organizer);
    await me.update((book) => queueSave(book, dinner));
    await expect(
      me.update((book) => queueSave(book, { ...dinner, id: "x", title: " " })),
    ).rejects.toThrow(/название/);
    const book = await me.book();
    expect(book.pending).toHaveLength(1);
    const damaged = { ...book, pending: [{ nonsense: 1 }, ...book.pending] };
    expect(parseBook(damaged).pending).toHaveLength(1);
  });
  it("keeps refused entries when the room closes", async () => {
    const me = device(organizer);
    server.people.delete("me");
    await me.update((book) => queueSave(book, dinner));
    await me.sync();
    server.room = false;
    const book = await me.sync();
    expect(keptRows(book).map((row) => row.expense.id)).toEqual(["dinner"]);
  });
  it("sends an expense once its person appears in the shared plan", async () => {
    const me = device(organizer);
    await me.update((book) => queueSave(book, { ...dinner, paidBy: "new" }));
    await me.sync();
    expect(bookProblems(await me.book())[0].problem).toBe("invalid");
    server.people.add("new");
    await me.sync();
    expect(bookProblems(await me.book())).toEqual([]);
    expect(server.items.size).toBe(1);
  });
  it("keeps everything on the device when the room is gone", async () => {
    const me = device(organizer);
    await me.update((book) => queueSave(book, dinner));
    await me.sync();
    server.room = false;
    const book = await me.sync();
    expect(book.gone).toBe(true);
    const guest = { ...dinner, id: "g", paidBy: "gone-person" };
    const rows = [
      ...bookRows(book),
      {
        expense: guest,
        people: { "gone-person": "Пётр" },
        revision: 1,
        waiting: false,
      },
    ];
    const kept = keepExpenses(sampleTrip, rows);
    expect(kept.expenses?.map((expense) => expense.id)).toEqual([
      "dinner",
      "g",
    ]);
    expect(kept.members.at(-1)).toEqual({ id: "gone-person", name: "Пётр" });
  });
  it("says that the database is not prepared", async () => {
    server.missing = true;
    await expect(device(organizer).sync()).rejects.toMatchObject({
      code: "ROOM_EXPENSES_NOT_READY",
    });
  });
  it("counts a repayment once when both people mark it", async () => {
    const [anna, me] = [device(friend), device(organizer)];
    await me.update((book) => queueSave(book, dinner));
    await me.sync();
    await anna.sync();
    const [debt] = settleUp([dinner]);
    for (const [phone, day] of [
      [anna, "2027-05-12"],
      [me, "2027-05-13"],
    ] as const) {
      const entry = await repayment(debt, [dinner], day);
      await phone.update((book) => queueSave(book, entry));
    }
    await anna.sync();
    await me.sync();
    await anna.sync();
    for (const phone of [anna, me]) {
      const book = await phone.book();
      expect(settleUp(bookRows(book).map((row) => row.expense))).toEqual([]);
      expect(bookProblems(book)).toEqual([]);
    }
  });
  it("moves a merged duplicate's expenses to the person who stays", async () => {
    const me = device(organizer);
    await me.update((book) =>
      queueSave(book, { ...dinner, splitAmong: ["me", "anna", "anna-2"] }),
    );
    await me.sync();
    await me.update((book) => movePerson(book, "anna", ["anna-2"], organizer));
    await me.sync();
    expect(server.items.get("dinner")?.expense.splitAmong).toEqual([
      "me",
      "anna",
    ]);
  });
  it("evens out a debt without adding to the spending", async () => {
    const [debt] = settleUp([dinner]);
    const paid = [dinner, await repayment(debt, [dinner], "2027-05-12")];
    expect(settleUp(paid)).toEqual([]);
    expect(totals(paid)).toEqual([{ currency: "TRY", amount: 6000 }]);
  });
});
