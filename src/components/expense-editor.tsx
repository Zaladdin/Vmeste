"use client";
import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import type { Trip } from "@/lib/model";
import {
  amountInput,
  CURRENCIES,
  parseAmount,
  type Expense,
} from "@/lib/expenses";
import { atlasDate } from "@/lib/atlas-day";
import { Dialog, Field, FormError } from "./dialog";

const DEFAULT_CURRENCY = "EUR";
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось сохранить расход.";

/** Form of one expense; `sharing` decides who is going to see a new one. */
export function ExpenseEditor({
  trip,
  me,
  item,
  lastCurrency,
  sharing,
  names = {},
  onSave,
  onDelete,
  onClose,
}: {
  trip: Trip;
  me?: string;
  item?: Expense;
  lastCurrency?: string;
  /** "choose": a new expense of a shared trip; "shared": one everybody has. */
  sharing?: "choose" | "shared";
  /** People of this expense who are no longer in the trip. */
  names?: Record<string, string>;
  onSave: (expense: Expense, shared: boolean) => Promise<void>;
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
  const people = [
    ...trip.members,
    ...[item?.paidBy ?? "", ...(item?.splitAmong ?? [])]
      .filter(
        (id, index, all) =>
          id &&
          all.indexOf(id) === index &&
          !trip.members.some((member) => member.id === id),
      )
      .map((id) => ({ id, name: `${names[id] ?? "Участник"} (не в плане)` })),
  ];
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
    if (!String(form.get("title") ?? "").trim()) {
      setError("Напишите, за что платили.");
      return;
    }
    if (!splitAmong.length) {
      setError("Отметьте, на кого делится расход.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const expense: Expense = {
        id: item?.id ?? crypto.randomUUID(),
        title: String(form.get("title") ?? "").trim(),
        amount,
        currency: String(form.get("currency")),
        paidBy: String(form.get("paidBy")),
        splitAmong,
        date: String(form.get("date")),
        ...(item?.kind ? { kind: item.kind } : {}),
      };
      await onSave(
        expense,
        sharing === "shared" ||
          (sharing === "choose" && form.get("shared") === "on"),
      );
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
      title={
        item?.kind === "repayment"
          ? "Возврат долга"
          : item
            ? "Расход"
            : "Новый расход"
      }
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
              // Guessing the payer would quietly record somebody else's debt.
              defaultValue={
                item?.paidBy ??
                me ??
                (trip.members.length === 1 ? trip.members[0].id : "")
              }
              required
            >
              <option value="" disabled>
                Выберите
              </option>
              {people.map((member) => (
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
          {people.length > 1 ? (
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
          {people.map((member) => (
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
        {sharing === "choose" ? (
          <label className="expense-sharing">
            <input type="checkbox" name="shared" defaultChecked />
            <span>
              Показать всем участникам поездки
              <small>Без отметки расход увидите только вы.</small>
            </span>
          </label>
        ) : null}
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
            <p>
              {sharing === "shared"
                ? "Удалить этот расход у всех участников?"
                : "Удалить этот расход?"}
            </p>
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
