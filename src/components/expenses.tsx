"use client";
import { useState, type FormEvent } from "react";
import { ArrowRight, Plus, Trash2, Wallet } from "lucide-react";
import { formatDate, type Trip } from "@/lib/model";
import {
  amountInput,
  CURRENCIES,
  formatMoney,
  parseAmount,
  settleUp,
  totals,
  type Expense,
} from "@/lib/expenses";
import { atlasDate } from "@/lib/atlas-day";
import { Dialog, Field, FormError } from "./dialog";

const DEFAULT_CURRENCY = "EUR";
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось сохранить расход.";

/** Shared costs of the trip and who owes whom, per currency. */
export function Expenses({
  trip,
  me,
  onSave,
  onEditMembers,
}: {
  trip: Trip;
  /** The participant who is "me", to preselect the payer. */
  me?: string;
  onSave: (expenses: Expense[]) => Promise<void>;
  onEditMembers: () => void;
}) {
  const [editing, setEditing] = useState<Expense | "new" | null>(null);
  const expenses = [...(trip.expenses ?? [])].sort(
    (a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title),
  );
  const nameOf = (id: string) =>
    trip.members.find((member) => member.id === id)?.name ?? "Участник";
  const transfers = settleUp(expenses);
  const sums = totals(expenses);

  return (
    <section className="expenses-section">
      <div className="travel-section-heading">
        <h2>Расходы</h2>
        <button
          className="button secondary"
          onClick={() => setEditing("new")}
          disabled={!trip.members.length}
        >
          <Plus size={17} aria-hidden="true" />
          Добавить расход
        </button>
      </div>
      {trip.members.length < 2 ? (
        <p className="expenses-note">
          Чтобы делить расходы, добавьте участников поездки.{" "}
          <button className="text-button" onClick={onEditMembers}>
            Участники
          </button>
        </p>
      ) : null}
      {expenses.length ? (
        <>
          <div className="expenses-summary">
            <p className="expenses-total">
              Всего:{" "}
              {sums
                .map((sum) => formatMoney(sum.amount, sum.currency))
                .join(" · ")}
            </p>
            <h3>Кто кому должен</h3>
            {transfers.length ? (
              <ul className="expenses-transfers">
                {transfers.map((transfer) => (
                  <li
                    key={`${transfer.currency}-${transfer.from}-${transfer.to}`}
                  >
                    <span>{nameOf(transfer.from)}</span>
                    <ArrowRight size={15} aria-label="платит" />
                    <span>{nameOf(transfer.to)}</span>
                    <strong>
                      {formatMoney(transfer.amount, transfer.currency)}
                    </strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Все в расчёте.</p>
            )}
          </div>
          <ul className="expenses-list">
            {expenses.map((expense) => (
              <li key={expense.id}>
                <button onClick={() => setEditing(expense)}>
                  <span className="expense-main">
                    <strong>{expense.title}</strong>
                    <small>
                      {formatDate(expense.date)} · платил(а){" "}
                      {nameOf(expense.paidBy)} ·{" "}
                      {expense.splitAmong.length === trip.members.length
                        ? "на всех"
                        : `на ${expense.splitAmong.length}`}
                    </small>
                  </span>
                  <span className="expense-amount">
                    {formatMoney(expense.amount, expense.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="empty-day">
          <Wallet size={30} aria-hidden="true" />
          <h3>Расходов пока нет</h3>
          <p>
            Записывайте, кто за что платил, — приложение посчитает, кто кому
            должен. Разные валюты считаются отдельно.
          </p>
        </div>
      )}
      {editing ? (
        <ExpenseEditor
          trip={trip}
          me={me}
          item={editing === "new" ? undefined : editing}
          lastCurrency={expenses[0]?.currency}
          onClose={() => setEditing(null)}
          onSave={async (next) => {
            const rest = (trip.expenses ?? []).filter((e) => e.id !== next.id);
            await onSave([...rest, next]);
          }}
          onDelete={async (id) => {
            await onSave((trip.expenses ?? []).filter((e) => e.id !== id));
          }}
        />
      ) : null}
    </section>
  );
}

function ExpenseEditor({
  trip,
  me,
  item,
  lastCurrency,
  onSave,
  onDelete,
  onClose,
}: {
  trip: Trip;
  me?: string;
  item?: Expense;
  lastCurrency?: string;
  onSave: (expense: Expense) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const today = atlasDate(trip.timeZone);
  const defaultDate =
    today >= trip.startDate && today <= trip.endDate ? today : trip.startDate;
  const currency = item?.currency ?? lastCurrency ?? DEFAULT_CURRENCY;
  const currencies = CURRENCIES.includes(
    currency as (typeof CURRENCIES)[number],
  )
    ? CURRENCIES
    : [currency, ...CURRENCIES];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = parseAmount(String(form.get("amount") ?? ""));
    const splitAmong = form.getAll("split").map(String);
    if (amount === null) {
      setError("Укажите сумму, например 12,50.");
      return;
    }
    if (!splitAmong.length) {
      setError("Отметьте, на кого делится расход.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave({
        id: item?.id ?? crypto.randomUUID(),
        title: String(form.get("title") ?? "").trim(),
        amount,
        currency: String(form.get("currency")),
        paidBy: String(form.get("paidBy")),
        splitAmong,
        date: String(form.get("date")),
      });
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!item) return;
    setBusy(true);
    try {
      await onDelete(item.id);
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={item ? "Расход" : "Новый расход"}
      onClose={onClose}
      dirty={dirty}
    >
      <form className="editor" onSubmit={submit} onInput={() => setDirty(true)}>
        <Field label="За что">
          <input
            name="title"
            defaultValue={item?.title}
            placeholder="Ужин, такси, музей…"
            maxLength={160}
            required
            autoFocus
          />
        </Field>
        <div className="form-grid">
          <Field label="Сумма">
            <input
              name="amount"
              inputMode="decimal"
              defaultValue={item ? amountInput(item.amount) : ""}
              placeholder="0,00"
              required
            />
          </Field>
          <Field label="Валюта">
            <select name="currency" defaultValue={currency}>
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="form-grid">
          <Field label="Кто платил">
            <select
              name="paidBy"
              defaultValue={item?.paidBy ?? me ?? trip.members[0]?.id}
            >
              {trip.members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Дата">
            <input
              type="date"
              name="date"
              defaultValue={item?.date ?? defaultDate}
              required
            />
          </Field>
        </div>
        <fieldset className="member-checks">
          <legend>На кого делится поровну</legend>
          {trip.members.length > 1 ? (
            <button
              type="button"
              className="text-button member-check-all"
              onClick={(event) => {
                const boxes = [
                  ...(event.currentTarget
                    .closest("fieldset")
                    ?.querySelectorAll<HTMLInputElement>(
                      'input[name="split"]',
                    ) ?? []),
                ];
                const select = boxes.some((box) => !box.checked);
                for (const box of boxes) box.checked = select;
                setDirty(true);
              }}
            >
              Все / никто
            </button>
          ) : null}
          {trip.members.map((member) => (
            <label key={member.id}>
              <input
                type="checkbox"
                name="split"
                value={member.id}
                defaultChecked={
                  item ? item.splitAmong.includes(member.id) : true
                }
              />
              {member.name}
            </label>
          ))}
        </fieldset>
        <FormError message={error} />
        <div className="form-actions">
          {item ? (
            <button
              type="button"
              className="button danger-quiet"
              onClick={() => setConfirm(true)}
              disabled={busy}
            >
              <Trash2 size={16} aria-hidden="true" />
              Удалить
            </button>
          ) : null}
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={busy}
          >
            Отмена
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить расход"}
          </button>
        </div>
        {confirm ? (
          <div className="confirm-inline" role="alert">
            <p>Удалить этот расход?</p>
            <button
              type="button"
              className="button danger"
              onClick={() => void remove()}
              disabled={busy}
            >
              Да, удалить
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setConfirm(false)}
              disabled={busy}
            >
              Оставить
            </button>
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
