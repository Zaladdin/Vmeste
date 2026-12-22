"use client";
import { useEffect, useState } from "react";
import { ArrowRight, Check, Plus, Users, Wallet } from "lucide-react";
import { atlasDate } from "@/lib/atlas-day";
import {
  bookProblems,
  bookRows,
  canChange,
  discardChange,
  queueDelete,
  queueSave,
  retryChange,
  type ExpenseProblem,
  type ExpenseRow,
} from "@/lib/expense-book";
import {
  formatMoney,
  repayment,
  settleUp,
  totals,
  type Expense,
  type Transfer,
} from "@/lib/expenses";
import { formatDate, type Trip } from "@/lib/model";
import { canonicalJson } from "@/lib/canonical";
import { countOf } from "@/lib/plural";
import { Dialog, FormError } from "./dialog";
import { ExpenseEditor } from "./expense-editor";
import type { SharedExpenses } from "./use-shared-expenses";
import "./expenses.css";

const EXPENSE_WORDS = { one: "расход", few: "расхода", many: "расходов" };
const PROBLEM_TEXT: Record<ExpenseProblem, string> = {
  conflict: "Этот расход тем временем изменил или удалил другой участник.",
  forbidden:
    "Чужой расход могут менять только организатор и администраторы комнаты.",
  invalid:
    "В расходе есть человек, которого нет в общем плане. Отправим, как только он там появится.",
  settled:
    "Похоже, этот долг уже закрыли: возврат мог отметить другой участник.",
  limit: "В поездке уже 1000 общих расходов — это предел.",
};
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось сохранить расход.";

type Editing =
  | { kind: "new" }
  | { kind: "own"; row: ExpenseRow }
  | { kind: "shared"; row: ExpenseRow }
  | Repaying;
type Repaying = { kind: "repay"; transfer: Transfer; shared: boolean };

function Summary({
  expenses,
  title,
  nameOf,
  onRepay,
}: {
  expenses: Expense[];
  title: string;
  nameOf: (id: string) => string;
  /** Undefined: the list may only be read. */
  onRepay?: (transfer: Transfer) => void;
}) {
  const sums = totals(expenses);
  const transfers = settleUp(expenses);
  return (
    <div className="expenses-summary">
      {sums.length ? (
        <p className="expenses-total">
          {title}:{" "}
          {sums.map((sum) => formatMoney(sum.amount, sum.currency)).join(" · ")}
        </p>
      ) : null}
      <h3>Кто кому должен</h3>
      {transfers.length ? (
        <ul className="expenses-transfers">
          {transfers.map((transfer) => (
            <li key={`${transfer.currency}-${transfer.from}-${transfer.to}`}>
              <span>{nameOf(transfer.from)}</span>
              <ArrowRight size={15} aria-label="платит" />
              <span>{nameOf(transfer.to)}</span>
              <strong>{formatMoney(transfer.amount, transfer.currency)}</strong>
              {onRepay ? (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => onRepay(transfer)}
                  aria-label={`Долг вернули: ${nameOf(transfer.from)} — ${nameOf(transfer.to)}`}
                >
                  <Check size={16} aria-hidden="true" />
                  Вернули
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Все в расчёте.</p>
      )}
    </div>
  );
}

function ExpenseList({
  rows,
  nameOf,
  everyone,
  onOpen,
}: {
  rows: ExpenseRow[];
  nameOf: (id: string, row: ExpenseRow) => string;
  /** How many people "на всех" means. */
  everyone: number;
  /** Undefined for a row this person may only read. */
  onOpen: (row: ExpenseRow) => (() => void) | undefined;
}) {
  return (
    <ul className="expenses-list">
      {rows.map((row) => {
        const { expense } = row;
        const open = onOpen(row);
        const content = (
          <>
            <span className="expense-main">
              <strong>{expense.title}</strong>
              <small>
                {expense.kind === "repayment"
                  ? `${formatDate(expense.date)} · ${nameOf(expense.paidBy, row)} → ${nameOf(expense.splitAmong[0], row)}`
                  : `${formatDate(expense.date)} · платил(а) ${nameOf(expense.paidBy, row)} · ${
                      expense.splitAmong.length === everyone
                        ? "на всех"
                        : `на ${expense.splitAmong.length}`
                    }`}
              </small>
              {row.waiting ? <small>Ещё не отправлен</small> : null}
              {!open && row.author ? (
                <small>Добавил(а) {row.author}</small>
              ) : null}
            </span>
            <span className="expense-amount">
              {formatMoney(expense.amount, expense.currency)}
            </span>
          </>
        );
        return (
          <li key={expense.id}>
            {open ? (
              <button onClick={open}>{content}</button>
            ) : (
              <div className="expense-readonly">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const newestFirst = (a: Expense, b: Expense) =>
  b.date.localeCompare(a.date) || a.title.localeCompare(b.title);

/** Costs of the trip and who owes whom: shared with friends and one's own. */
export function Expenses({
  trip,
  me,
  userId = "",
  shared,
  startNew = false,
  onSave,
  onKeepShared,
  onMe,
  onInvite,
  onEditMembers,
}: {
  trip: Trip;
  /** The participant who is "me", to preselect the payer. */
  me?: string;
  userId?: string;
  shared: SharedExpenses;
  /** Open the form of a new expense right away. */
  startNew?: boolean;
  /** Save one's own expenses with the trip. */
  onSave: (expenses: Expense[]) => Promise<void>;
  /** The room is gone: move its expenses into the trip. */
  onKeepShared: () => Promise<void>;
  /** The person said who they are in this trip. */
  onMe: (memberId: string) => void;
  onInvite: () => void;
  onEditMembers: () => void;
}) {
  const [editing, setEditing] = useState<Editing | null>(
    startNew && trip.members.length ? { kind: "new" } : null,
  );
  const [error, setError] = useState("");
  /** How many entries the open question is about. */
  const [sharingAll, setSharingAll] = useState(0);
  const [busy, setBusy] = useState(false);
  const { status, book } = shared;
  const common =
    status === "ready" || status === "offline" || status === "checking";
  const rows = bookRows(book).sort((a, b) => newestFirst(a.expense, b.expense));
  const sharedIds = new Set(rows.map((row) => row.expense.id));
  // An expense being moved is in both places until the trip is saved.
  const own = (trip.expenses ?? [])
    .filter((expense) => !sharedIds.has(expense.id))
    .sort(newestFirst);
  const problems = common ? bookProblems(book) : [];
  const nameOf = (id: string, row?: ExpenseRow): string =>
    id === me
      ? "Вы"
      : (trip.members.find((member) => member.id === id)?.name ??
        row?.people[id] ??
        rows.find((item) => item.people[id])?.people[id] ??
        "Участник");
  const titleOf = (id: string) => {
    const expense = confirmed.get(id);
    return expense
      ? `${expense.title}, ${formatMoney(expense.amount, expense.currency)}`
      : "расход";
  };
  const isNew = (id: string) =>
    !book.items.some((item) => item.expense.id === id);
  const confirmed = new Map(
    book.items.map((item) => [item.expense.id, item.expense]),
  );
  const duplicates = (trip.expenses ?? [])
    .filter((expense) => confirmed.has(expense.id))
    .map((expense) => expense.id)
    .join();
  // Sharing was interrupted half-way: the shared entry is the real one, and the
  // old private copy would come back once somebody deletes it. A copy that was
  // edited on another device stays as an entry of its own.
  useEffect(() => {
    if (duplicates)
      onSave(
        (trip.expenses ?? []).flatMap((item) => {
          const common = confirmed.get(item.id);
          if (!common) return [item];
          return canonicalJson(common) === canonicalJson(item)
            ? []
            : [{ ...item, id: crypto.randomUUID() }];
        }),
      ).catch(() => {
        /* Something else is being saved: tried again on the next change. */
      });
  }, [duplicates, book.version]);
  async function run(task: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      await task();
      return true;
    } catch (failure) {
      setError(messageOf(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const saveOwn = (expense: Expense) =>
    onSave([
      ...(trip.expenses ?? []).filter((item) => item.id !== expense.id),
      expense,
    ]);
  /** First into the shared list, then out of the trip: nothing is lost between. */
  async function shareAll() {
    const next = await shared.change((current) =>
      own.reduce((list, expense) => queueSave(list, expense), current),
    );
    const moved = new Set(next.pending.map((op) => op.id));
    await onSave((trip.expenses ?? []).filter((item) => !moved.has(item.id)));
    setSharingAll(0);
  }
  async function markRepaid({ transfer, shared: common }: Repaying) {
    const list = common ? rows.map((row) => row.expense) : own;
    const open = settleUp(list).some(
      (item) => canonicalJson(item) === canonicalJson(transfer),
    );
    if (!open)
      throw new Error(
        "Расчёт тем временем изменился: возможно, этот возврат уже отметили. Закройте окно и проверьте список.",
      );
    const entry = await repayment(transfer, list, today);
    if (common) await shared.change((current) => queueSave(current, entry));
    else await saveOwn(entry);
    setEditing(null);
  }
  const today = atlasDate(trip.timeZone);
  const open = (row: ExpenseRow) =>
    canChange(row, book, userId)
      ? () => setEditing({ kind: "shared", row })
      : undefined;
  const repaying = editing?.kind === "repay" ? editing : null;
  const lastCurrency = (rows[0]?.expense ?? own[0])?.currency;

  return (
    <section className="expenses-section">
      <div className="travel-section-heading">
        <h2>Расходы</h2>
        <button
          className="button secondary"
          onClick={() => setEditing({ kind: "new" })}
          disabled={!trip.members.length}
        >
          <Plus size={17} aria-hidden="true" />
          Добавить расход
        </button>
      </div>
      <p className="expenses-note">
        {status === "ready" ? (
          "Общие расходы видят и добавляют все участники поездки."
        ) : status === "offline" ? (
          "Нет связи с общими расходами. Новые записи отправятся сами, когда она появится."
        ) : status === "not-ready" ? (
          "Общие расходы ещё не подключены к базе, поэтому эти записи видите только вы."
        ) : status === "checking" ? (
          "Проверяем общие расходы…"
        ) : shared.known ? (
          <>
            Сейчас расходы видите только вы. Чтобы вести их вместе,{" "}
            <button className="text-button" onClick={onInvite}>
              пригласите друзей
            </button>
            .
          </>
        ) : (
          "Открываем расходы…"
        )}
      </p>
      {!me && trip.members.length ? (
        <label className="expenses-me">
          Кто вы в этой поездке?
          <select value="" onChange={(event) => onMe(event.target.value)}>
            <option value="" disabled>
              Выберите себя
            </option>
            {trip.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {trip.members.length < 2 ? (
        <p className="expenses-note">
          Чтобы делить расходы, добавьте участников поездки.{" "}
          <button className="text-button" onClick={onEditMembers}>
            Участники
          </button>
        </p>
      ) : null}
      <FormError message={error} />
      {problems.map((op) => (
        <div className="expense-problem" role="alert" key={op.opId}>
          <p>
            <strong>
              {op.expense
                ? `Не отправлено: ${op.expense.title}, ${formatMoney(op.expense.amount, op.expense.currency)}.`
                : `Не удалено: ${titleOf(op.id)}.`}
            </strong>{" "}
            {op.problem === "conflict" &&
            op.expense?.kind === "repayment" &&
            isNew(op.id)
              ? "Этот возврат уже отмечали, а потом удалили."
              : PROBLEM_TEXT[op.problem!]}
          </p>
          <div>
            {op.problem === "conflict" || op.problem === "settled" ? (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    shared.change((current) => retryChange(current, op.id)),
                  )
                }
              >
                {!op.expense
                  ? "Всё равно удалить"
                  : op.expense.kind === "repayment"
                    ? "Отметить всё равно"
                    : "Отправить мой вариант"}
              </button>
            ) : null}
            {op.expense &&
            (op.problem === "invalid" || op.problem === "limit") &&
            isNew(op.id) ? (
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    // A new id: the shared one is being withdrawn.
                    await saveOwn({
                      ...op.expense!,
                      id: crypto.randomUUID(),
                    });
                    await shared.change((current) =>
                      discardChange(current, op.id),
                    );
                  })
                }
              >
                Оставить только у меня
              </button>
            ) : null}
            <button
              className="text-button"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  shared.change((current) => discardChange(current, op.id)),
                )
              }
            >
              {op.problem === "conflict"
                ? "Оставить как у всех"
                : op.expense
                  ? "Отменить мою запись"
                  : "Понятно"}
            </button>
          </div>
        </div>
      ))}
      {rows.length ? (
        <>
          <Summary
            expenses={rows.map((row) => row.expense)}
            title="Всего"
            nameOf={nameOf}
            onRepay={
              common
                ? (transfer) =>
                    setEditing({ kind: "repay", transfer, shared: true })
                : undefined
            }
          />
          <ExpenseList
            rows={rows}
            nameOf={nameOf}
            everyone={trip.members.length}
            onOpen={common ? open : () => undefined}
          />
        </>
      ) : null}
      {own.length ? (
        <div className="expenses-own">
          {common || rows.length ? (
            <h3>Только у вас · {countOf(own.length, EXPENSE_WORDS)}</h3>
          ) : null}
          {common ? (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setSharingAll(own.length)}
            >
              <Users size={17} aria-hidden="true" />
              Сделать общими
            </button>
          ) : null}
          <Summary
            expenses={own}
            title="Всего"
            nameOf={nameOf}
            onRepay={(transfer) =>
              setEditing({ kind: "repay", transfer, shared: false })
            }
          />
          <ExpenseList
            rows={own.map((expense) => ({
              expense,
              people: {},
              revision: 0,
              waiting: false,
            }))}
            nameOf={nameOf}
            everyone={trip.members.length}
            onOpen={(row) => () => setEditing({ kind: "own", row })}
          />
        </div>
      ) : null}
      {shared.closed.length ? (
        <div className="expenses-own">
          <h3>
            Из закрытой комнаты · {countOf(shared.closed.length, EXPENSE_WORDS)}
          </h3>
          <p className="expenses-note">
            Комнату удалили, или вас в ней больше нет. Эти записи остались
            только на этом устройстве.
          </p>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => void run(onKeepShared)}
          >
            Сохранить эти расходы у себя
          </button>
          <ExpenseList
            rows={shared.closed}
            nameOf={nameOf}
            everyone={trip.members.length}
            onOpen={() => undefined}
          />
        </div>
      ) : null}
      {!rows.length && !own.length && !shared.closed.length ? (
        <div className="empty-day">
          <Wallet size={30} aria-hidden="true" />
          <h3>Расходов пока нет</h3>
          <p>
            Записывайте, кто за что платил, — приложение посчитает, кто кому
            должен. Разные валюты считаются отдельно.
          </p>
        </div>
      ) : null}
      {sharingAll ? (
        <Dialog
          title="Сделать расходы общими?"
          onClose={() => setSharingAll(0)}
        >
          <p className="muted">
            Все участники поездки увидят ваши записи (
            {countOf(sharingAll, EXPENSE_WORDS)}), и суммы войдут в общий
            расчёт.
          </p>
          <FormError message={error} />
          <div className="form-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setSharingAll(0)}
            >
              Оставить только у меня
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void run(shareAll)}
            >
              Сделать общими
            </button>
          </div>
        </Dialog>
      ) : null}
      {repaying ? (
        <Dialog title="Долг вернули?" onClose={() => setEditing(null)}>
          <p>
            {nameOf(repaying.transfer.from)} → {nameOf(repaying.transfer.to)},{" "}
            <strong>
              {formatMoney(
                repaying.transfer.amount,
                repaying.transfer.currency,
              )}
            </strong>
          </p>
          <p className="muted">
            Приложение только отметит возврат в расчёте. Деньги оно не
            переводит.
          </p>
          <FormError message={error} />
          <div className="form-actions">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Отмена
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void run(() => markRepaid(repaying))}
            >
              Да, вернули
            </button>
          </div>
        </Dialog>
      ) : null}
      {editing?.kind === "new" ||
      editing?.kind === "own" ||
      editing?.kind === "shared" ? (
        <ExpenseEditor
          trip={trip}
          me={me}
          item={editing.kind === "new" ? undefined : editing.row.expense}
          sharing={
            editing.kind === "shared"
              ? "shared"
              : editing.kind === "new" && common
                ? "choose"
                : undefined
          }
          names={editing.kind === "shared" ? editing.row.people : undefined}
          lastCurrency={lastCurrency}
          onClose={() => setEditing(null)}
          onSave={async (expense, toAll) => {
            const seen = editing.kind === "shared" ? editing.row : undefined;
            if (toAll)
              await shared.change((book) => queueSave(book, expense, seen));
            else await saveOwn(expense);
          }}
          onDelete={async (id) => {
            if (editing.kind === "shared")
              await shared.change((book) => queueDelete(book, id, editing.row));
            else
              await onSave(
                (trip.expenses ?? []).filter((item) => item.id !== id),
              );
          }}
        />
      ) : null}
    </section>
  );
}
