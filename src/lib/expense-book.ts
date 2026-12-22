/**
 * The shared expenses of one room as this device knows them: what the server
 * confirmed and what was entered here and still waits to be sent.
 */
import { z } from "zod";
import { canonicalJson } from "./canonical";
import { balances, expenseSchema, type Expense } from "./expenses";
import type { Trip } from "./model";

const serverExpenseSchema = z
  .object({
    expense: expenseSchema,
    /** Names from the time of saving, for people removed from the plan. */
    people: z.record(z.string(), z.string()),
    created_by: z.uuid(),
    author: z.string().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ServerExpense = z.infer<typeof serverExpenseSchema>;
/** One unreadable entry must not hide all the others. */
const readable = <T>(schema: z.ZodType<T>) =>
  z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const result = schema.safeParse(item);
      return result.success ? [result.data] : [];
    }),
  );
export const expenseListSchema = z
  .object({
    version: z.number().int().nonnegative(),
    /** Organizer or admin: may change everybody's expenses. */
    manager: z.boolean(),
    /** Accounts in the room. */
    members: z.number().int().nonnegative(),
    /** Null: nothing changed since the version asked about. */
    expenses: readable(serverExpenseSchema).nullable(),
  })
  .strict();
export type ExpenseList = z.infer<typeof expenseListSchema>;
export { serverExpenseSchema };

/** As the expense schema and the database allow. */
const MAX_ID_LENGTH = 100;
export const PROBLEMS = [
  /** Somebody changed or deleted the expense meanwhile. */
  "conflict",
  "forbidden",
  /** Names a person who is not in the shared plan (yet). */
  "invalid",
  "limit",
  /** A repayment of a debt that others have already closed. */
  "settled",
] as const;
export type ExpenseProblem = (typeof PROBLEMS)[number];

const pendingSchema = z
  .object({
    /** Tells a newer edit from the one being sent. */
    opId: z.string(),
    id: z.string(),
    /** Null: delete. */
    expense: expenseSchema.nullable(),
    /** Server revision this change is based on; 0 for a new expense. */
    expected: z.number().int().nonnegative(),
    problem: z.enum(PROBLEMS).optional(),
    /**
     * What was already sent over the same base. If an answer was lost, the
     * server may hold one of these: that is no one else's change.
     */
    sent: z.array(expenseSchema).optional(),
    /** The person insists on a repayment that looks superfluous. */
    insisted: z.boolean().optional(),
  })
  .strict();
export type PendingExpense = z.infer<typeof pendingSchema>;

const bookSchema = z
  .object({
    version: z.number().int().nonnegative(),
    manager: z.boolean(),
    members: z.number().int().nonnegative(),
    items: readable(serverExpenseSchema),
    pending: readable(pendingSchema),
    /** The room was deleted or this account left it. */
    gone: z.boolean().optional(),
  })
  .strict();
export type ExpenseBook = z.infer<typeof bookSchema>;

export const EMPTY_BOOK: ExpenseBook = {
  version: 0,
  manager: false,
  members: 0,
  items: [],
  pending: [],
};
export function parseBook(value: unknown): ExpenseBook {
  const result = bookSchema.safeParse(value);
  return result.success ? result.data : EMPTY_BOOK;
}

export interface ExpenseRow {
  expense: Expense;
  people: Record<string, string>;
  /** Undefined while it is known only on this device. */
  createdBy?: string;
  author?: string | null;
  /** Server version the person knows; 0 before the first confirmation. */
  revision: number;
  /** Entered here and not confirmed by the server yet. */
  waiting: boolean;
}

/** The list as the person should see it: with the changes made here. */
export function bookRows(book: ExpenseBook): ExpenseRow[] {
  return rowsWith(
    book,
    // A refused change must not look as if everybody had it.
    (op) => !op.problem || op.problem === "invalid",
  );
}
/**
 * The list for the person's own copy: with their refused entries too. Once the
 * room is gone their own version of an edited expense is the one that counts.
 */
export function keptRows(book: ExpenseBook): ExpenseRow[] {
  const known = new Set(book.items.map((item) => item.expense.id));
  return rowsWith(
    book,
    (op) =>
      !op.problem ||
      op.problem === "invalid" ||
      (op.expense !== null &&
        op.problem !== "settled" &&
        (Boolean(book.gone) || !known.has(op.id))),
  );
}
function rowsWith(
  book: ExpenseBook,
  shown: (op: PendingExpense) => boolean,
): ExpenseRow[] {
  const changes = new Map(book.pending.filter(shown).map((op) => [op.id, op]));
  const known = new Set(book.items.map((item) => item.expense.id));
  const rows = book.items.flatMap((item): ExpenseRow[] => {
    const op = changes.get(item.expense.id);
    if (op && !op.expense) return [];
    return [
      {
        expense: op?.expense ?? item.expense,
        people: item.people,
        createdBy: item.created_by,
        author: item.author,
        // One's own text is shown: the version under it was not seen.
        revision: op?.expected ?? item.revision,
        waiting: Boolean(op),
      },
    ];
  });
  const added = [...changes.values()].flatMap((op): ExpenseRow[] =>
    op.expense && !known.has(op.id)
      ? [{ expense: op.expense, people: {}, revision: 0, waiting: true }]
      : [],
  );
  return [...rows, ...added];
}

export const bookProblems = (book: ExpenseBook): PendingExpense[] =>
  book.pending.filter((op) => op.problem);

const revisionOf = (book: ExpenseBook, id: string) =>
  book.items.find((item) => item.expense.id === id)?.revision ?? 0;

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** The version a change replaces: the one the person was looking at. */
function baseOf(book: ExpenseBook, id: string, seen?: ExpenseRow): number {
  const earlier = book.pending.find((op) => op.id === id);
  // An unsent change keeps its base, or a conflict would go unnoticed. After a
  // refusal the person has seen the current version; an entry waiting for its
  // person is still shown instead of it.
  if (earlier && (!earlier.problem || earlier.problem === "invalid"))
    return earlier.expected;
  const current = book.items.find((item) => item.expense.id === id);
  // Changed or deleted under the open form: the server has to refuse.
  return seen && !same(current?.expense, seen.expense)
    ? seen.revision
    : revisionOf(book, id);
}

function queue(
  book: ExpenseBook,
  id: string,
  expense: Expense | null,
  seen?: ExpenseRow,
): ExpenseBook {
  const earlier = book.pending.find((op) => op.id === id);
  const op: PendingExpense = {
    opId: crypto.randomUUID(),
    id,
    expense,
    expected: baseOf(book, id, seen),
    ...(earlier?.sent ? { sent: earlier.sent } : {}),
  };
  return {
    ...book,
    pending: [...book.pending.filter((item) => item.id !== id), op],
  };
}
/** `seen`: the row the person opened to change it. */
export function queueSave(
  book: ExpenseBook,
  expense: Expense,
  seen?: ExpenseRow,
): ExpenseBook {
  // An entry that cannot be read back later would be lost without a word.
  const checked = expenseSchema.safeParse({
    ...expense,
    // The database refuses control characters and halves of an emoji.
    title: expense.title.replace(
      /[\u0000-\u001f\u007f]|[\ud800-\udfff]/gu,
      " ",
    ),
  });
  if (!checked.success)
    throw new Error("Проверьте название, сумму и дату расхода.");
  return queue(book, expense.id, checked.data, seen);
}
export const queueDelete = (
  book: ExpenseBook,
  id: string,
  seen?: ExpenseRow,
): ExpenseBook => queue(book, id, null, seen);

/** Send a refused change once more, over the version known now. */
export function retryChange(book: ExpenseBook, id: string): ExpenseBook {
  const refused = book.pending.find((op) => op.id === id);
  if (!refused) return book;
  const { expense } = refused;
  if (refused.problem === "settled" && expense)
    return insist(queueSave(book, expense), id);
  if (revisionOf(book, id) || !expense) return queue(book, id, expense);
  // Deleted for everybody meanwhile: it comes back as a new expense. Both
  // people may repeat a repayment, so its new id is the same on every phone.
  const repeated = `${id}-again`;
  const again =
    expense.kind === "repayment" && repeated.length <= MAX_ID_LENGTH
      ? repeated
      : crypto.randomUUID();
  return queueSave(withoutChange(book, id), { ...expense, id: again });
}
const insist = (book: ExpenseBook, id: string): ExpenseBook => ({
  ...book,
  pending: book.pending.map((op) =>
    op.id === id ? { ...op, insisted: true } : op,
  ),
});
const withoutChange = (book: ExpenseBook, id: string): ExpenseBook => ({
  ...book,
  pending: book.pending.filter((op) => op.id !== id),
});
export function discardChange(book: ExpenseBook, id: string): ExpenseBook {
  const op = book.pending.find((item) => item.id === id);
  // Such an entry is sent again and again: the server may be accepting it just
  // now, so it has to be told as well.
  return op?.problem === "invalid" && op.expense && op.expected === 0
    ? queue(book, id, null)
    : withoutChange(book, id);
}

/** Remember what goes out, before it does. */
export function markSent(book: ExpenseBook, sent: PendingExpense): ExpenseBook {
  const { expense } = sent;
  if (!expense || sent.sent?.some((item) => same(item, expense))) return book;
  return {
    ...book,
    pending: book.pending.map((op) =>
      op.opId === sent.opId
        ? { ...op, sent: [...(op.sent ?? []), expense] }
        : op,
    ),
  };
}

/** Whether both sides of a new repayment still have this much to settle. */
export function stillOwed(book: ExpenseBook, op: PendingExpense): boolean {
  const { expense } = op;
  if (expense?.kind !== "repayment" || op.expected || op.insisted) return true;
  const others = bookRows(book).flatMap((row) =>
    row.expense.id === op.id ? [] : [row.expense],
  );
  const people = balances(others).get(expense.currency);
  const balance = (id: string) => people?.get(id) ?? 0;
  return (
    -balance(expense.paidBy) >= expense.amount &&
    balance(expense.splitAmong[0]) >= expense.amount
  );
}

/** The server accepted a change; `item` is null after a deletion. */
export function confirmChange(
  book: ExpenseBook,
  sent: PendingExpense,
  item: ServerExpense | null,
): ExpenseBook {
  const others = book.items.filter((entry) => entry.expense.id !== sent.id);
  return {
    ...book,
    items: item ? [...others, item] : others,
    pending: book.pending.flatMap((op) => {
      if (op.opId === sent.opId) return [];
      // Edited again while it was being sent: goes over the saved version.
      if (op.id !== sent.id) return [op];
      const { sent: _sent, ...newer } = op;
      return [{ ...newer, expected: item?.revision ?? 0 }];
    }),
  };
}
export function refuseChange(
  book: ExpenseBook,
  sent: PendingExpense,
  problem: ExpenseProblem,
): ExpenseBook {
  return {
    ...book,
    pending: book.pending.map((op) =>
      op.opId === sent.opId ? { ...op, problem } : op,
    ),
  };
}
export function applyList(book: ExpenseBook, list: ExpenseList): ExpenseBook {
  const { gone: _gone, ...rest } = book;
  const items = list.expenses ?? book.items;
  const known = new Map(items.map((item) => [item.expense.id, item]));
  /** The "other" change was one's own, only its answer had been lost. */
  const rebased = (op: PendingExpense): PendingExpense => {
    const current = known.get(op.id);
    if (op.problem !== "conflict" || !current) return op;
    if (!op.sent?.some((item) => same(item, current.expense))) return op;
    const { problem: _problem, sent: _sent, ...again } = op;
    return { ...again, expected: current.revision };
  };
  return {
    ...rest,
    version: list.version,
    manager: list.manager,
    members: list.members,
    items,
    // Two people marked the same debt as paid: once is enough.
    pending: book.pending
      .filter(
        (op) =>
          !(
            op.problem &&
            op.expected === 0 &&
            op.expense?.kind === "repayment" &&
            known.has(op.id)
          ),
      )
      .map(rebased),
  };
}

/** Duplicates of a person were merged: their expenses move to `keepId`. */
export function movePerson(
  book: ExpenseBook,
  keepId: string,
  mergeIds: string[],
  userId: string,
): ExpenseBook {
  const move = (id: string) => (mergeIds.includes(id) ? keepId : id);
  const moved = (expense: Expense): Expense => ({
    ...expense,
    paidBy: move(expense.paidBy),
    splitAmong: [...new Set(expense.splitAmong.map(move))],
  });
  const undecided = new Set(bookProblems(book).map((op) => op.id));
  // An entry waiting for a decision stays that person's to decide.
  const start: ExpenseBook = {
    ...book,
    pending: book.pending.map((op) =>
      op.problem && op.expense ? { ...op, expense: moved(op.expense) } : op,
    ),
  };
  return bookRows(book).reduce((current, row) => {
    const next = moved(row.expense);
    if (same(next, row.expense) || undecided.has(row.expense.id))
      return current;
    return canChange(row, book, userId)
      ? queueSave(current, next, row)
      : current;
  }, start);
}

/** The author, the organizer and admins change an expense. */
export const canChange = (
  row: ExpenseRow,
  book: Pick<ExpenseBook, "manager">,
  userId: string,
): boolean => !row.createdBy || row.createdBy === userId || book.manager;

/**
 * The trip with these shared expenses as its own: for a full copy, or when the
 * room is gone. People already removed from the plan come back by name.
 */
export function keepExpenses(trip: Trip, rows: ExpenseRow[]): Trip {
  if (!rows.length) return trip;
  const added = new Map(rows.map((row) => [row.expense.id, row]));
  // The shared version is the one people corrected.
  const own = (trip.expenses ?? []).filter((item) => !added.has(item.id));
  const members = new Map(trip.members.map((m) => [m.id, m]));
  for (const { expense, people } of added.values())
    for (const id of [expense.paidBy, ...expense.splitAmong])
      if (!members.has(id))
        members.set(id, { id, name: (people[id] ?? "Участник").slice(0, 60) });
  return {
    ...trip,
    members: [...members.values()],
    expenses: [...own, ...[...added.values()].map((row) => row.expense)],
  };
}
