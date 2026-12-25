/** Exchange of a room's shared expenses with the server. */
import { z } from "zod";
import {
  applyList,
  confirmChange,
  expenseListSchema,
  markSent,
  refuseChange,
  serverExpenseSchema,
  stillOwed,
  type ExpenseBook,
  type ExpenseList,
  type ExpenseProblem,
  type PendingExpense,
  type ServerExpense,
} from "./expense-book";
import { RoomClientError, roomRpc, type RoomErrorCode } from "./room-client";

function notReady(error: unknown): never {
  if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
    throw new RoomClientError("ROOM_EXPENSES_NOT_READY");
  throw error;
}
function checked<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new RoomClientError("ROOM_INVALID_RESPONSE");
  return result.data;
}

async function listExpenses(
  userId: string,
  roomId: string,
  version: number,
): Promise<ExpenseList> {
  const data = await roomRpc(userId, "list_trip_room_expenses", {
    p_room_id: roomId,
    p_version: version,
  }).catch(notReady);
  return checked(expenseListSchema, data);
}
async function sendChange(
  userId: string,
  roomId: string,
  change: PendingExpense,
): Promise<ServerExpense | null> {
  if (!change.expense) {
    await roomRpc(userId, "delete_trip_room_expense", {
      p_room_id: roomId,
      p_id: change.id,
      p_expected_revision: change.expected,
    }).catch(notReady);
    return null;
  }
  const data = await roomRpc(userId, "save_trip_room_expense", {
    p_room_id: roomId,
    p_expense: change.expense,
    p_expected_revision: change.expected,
  }).catch(notReady);
  return checked(serverExpenseSchema, data);
}

/** Answers that will not change by sending the same thing again. */
const REFUSALS: Partial<Record<RoomErrorCode, ExpenseProblem>> = {
  ROOM_CONFLICT: "conflict",
  ROOM_EXPENSE_FORBIDDEN: "forbidden",
  ROOM_INVALID_EXPENSE: "invalid",
  ROOM_LIMIT: "limit",
};

type Update = (
  change: (book: ExpenseBook) => ExpenseBook,
) => Promise<ExpenseBook>;

/** A person just added to the trip reaches the shared plan a little later:
 * only this refusal is worth repeating. */
export const isSendable = (change: PendingExpense): boolean =>
  !change.problem || change.problem === "invalid";

async function sendAll(userId: string, roomId: string, update: Update) {
  const { pending } = await update((current) => current);
  for (const { opId } of pending) {
    // Withdrawn, replaced or already sent by another tab meanwhile.
    const latest = await update((current) => current);
    const change = latest.pending.find((op) => op.opId === opId);
    if (!change || !isSendable(change)) continue;
    if (!stillOwed(latest, change)) {
      await update((current) => refuseChange(current, change, "settled"));
      continue;
    }
    await update((current) => markSent(current, change));
    try {
      const saved = await sendChange(userId, roomId, change);
      await update((current) => confirmChange(current, change, saved));
    } catch (error) {
      const problem =
        error instanceof RoomClientError ? REFUSALS[error.code] : undefined;
      if (!problem) throw error;
      await update((current) => refuseChange(current, change, problem));
    }
  }
}
async function bringIn(
  userId: string,
  roomId: string,
  update: Update,
): Promise<ExpenseBook> {
  const { version } = await update((current) => current);
  const list = await listExpenses(userId, roomId, version);
  return update((current) =>
    // Another tab may have stored a newer list while this one was loading.
    list.expenses === null && current.version !== list.version
      ? current
      : applyList(current, list),
  );
}

/**
 * One round: send what waits, then bring in what others did. `update` changes
 * the stored book in one step, so an expense entered meanwhile is not lost.
 * Throws when the server cannot be reached; everything unsent stays queued.
 */
export async function syncExpenses(
  userId: string,
  roomId: string,
  update: Update,
): Promise<ExpenseBook> {
  try {
    const before = await update((current) => current);
    // Somebody else may have marked the same repayment already.
    if (before.pending.some((op) => op.expense?.kind === "repayment"))
      await bringIn(userId, roomId, update);
    await sendAll(userId, roomId, update);
    const book = await bringIn(userId, roomId, update);
    // One's own lost answer looked like a conflict until the list came.
    if (!book.pending.some((op) => !op.problem)) return book;
    await sendAll(userId, roomId, update);
    return await bringIn(userId, roomId, update);
  } catch (error) {
    if (!(error instanceof RoomClientError) || error.code !== "ROOM_NOT_FOUND")
      throw error;
    return update((current) => ({ ...current, gone: true }));
  }
}
