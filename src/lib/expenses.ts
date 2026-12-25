import { z } from "zod";

/** Amounts are kept in minor units (cents) to avoid floating-point drift. */
export const MAX_AMOUNT_MINOR = 100_000_000_00;
export const CURRENCIES = [
  "AZN",
  "EUR",
  "USD",
  "TRY",
  "RUB",
  "GEL",
  "AED",
  "GBP",
] as const;
export const DEFAULT_CURRENCY = "EUR";
/** The usual currencies, and the current one when it is not among them. */
export function currencyOptions(current: string): readonly string[] {
  return CURRENCIES.some((code) => code === current)
    ? CURRENCIES
    : [current, ...CURRENCIES];
}

/** An amount in minor units with its currency. */
export const moneySchema = z
  .object({
    amount: z.number().int().positive().max(MAX_AMOUNT_MINOR),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .strict();
export type Money = z.infer<typeof moneySchema>;

const id = z.string().min(1).max(100);
export const expenseSchema = z
  .object({
    id,
    title: z.string().trim().min(1).max(160),
    amount: z.number().int().positive().max(MAX_AMOUNT_MINOR),
    currency: z.string().regex(/^[A-Z]{3}$/),
    paidBy: id,
    splitAmong: z.array(id).min(1).max(50),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Money handed back: evens out a debt, is not spent on the trip. */
    kind: z.literal("repayment").optional(),
  })
  .strict();
export type Expense = z.infer<typeof expenseSchema>;

/** Split an amount equally; leftover cents go to the first people in order. */
export function splitShares(amount: number, people: number): number[] {
  const base = Math.floor(amount / people);
  const rest = amount - base * people;
  return Array.from({ length: people }, (_, index) =>
    index < rest ? base + 1 : base,
  );
}

/**
 * Net balance per person and currency: positive means others owe them.
 * Currencies are never converted into each other.
 */
export function balances(
  expenses: readonly Expense[],
): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  const add = (currency: string, person: string, value: number) => {
    const people = result.get(currency) ?? new Map<string, number>();
    people.set(person, (people.get(person) ?? 0) + value);
    result.set(currency, people);
  };
  for (const expense of expenses) {
    add(expense.currency, expense.paidBy, expense.amount);
    const shares = splitShares(expense.amount, expense.splitAmong.length);
    expense.splitAmong.forEach((person, index) =>
      add(expense.currency, person, -shares[index]),
    );
  }
  return result;
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
  currency: string;
}

/** Few transfers that settle everyone: largest debtor pays largest creditor. */
export function settleUp(expenses: readonly Expense[]): Transfer[] {
  const transfers: Transfer[] = [];
  for (const [currency, people] of balances(expenses)) {
    const debtors = [...people]
      .filter(([, value]) => value < 0)
      .map(([person, value]) => ({ person, left: -value }))
      .sort((a, b) => b.left - a.left || a.person.localeCompare(b.person));
    const creditors = [...people]
      .filter(([, value]) => value > 0)
      .map(([person, value]) => ({ person, left: value }))
      .sort((a, b) => b.left - a.left || a.person.localeCompare(b.person));
    let d = 0;
    let c = 0;
    while (d < debtors.length && c < creditors.length) {
      const amount = Math.min(debtors[d].left, creditors[c].left);
      transfers.push({
        from: debtors[d].person,
        to: creditors[c].person,
        amount,
        currency,
      });
      debtors[d].left -= amount;
      creditors[c].left -= amount;
      if (debtors[d].left === 0) d++;
      if (creditors[c].left === 0) c++;
    }
  }
  return transfers;
}

/** Sums per currency, largest first. Currencies are never converted. */
export function sumByCurrency(items: readonly Money[]): Money[] {
  const sums = new Map<string, number>();
  for (const { currency, amount } of items)
    sums.set(currency, (sums.get(currency) ?? 0) + amount);
  return [...sums]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => b.amount - a.amount);
}

/** Totals spent per currency; repayments are not spending. */
export function totals(expenses: readonly Expense[]): Money[] {
  return sumByCurrency(expenses.filter((item) => item.kind !== "repayment"));
}

/** "12,50", "12.5", "1 250" → minor units; null when it is not an amount. */
export function parseAmount(raw: string): number | null {
  const value = raw.replace(/[\s ]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor > 0 && minor <= MAX_AMOUNT_MINOR ? minor : null;
}

/** Minor units back to an editable string: 1250 → "12,50". */
export function amountInput(minor: number): string {
  const whole = Math.floor(minor / 100);
  const cents = minor % 100;
  return cents ? `${whole},${String(cents).padStart(2, "0")}` : String(whole);
}

/**
 * The debt is paid back: `from` gave `to` the money. Both may mark it on their
 * phones, so the id comes from the debt and the list it was counted from: the
 * second mark is the same entry, not another payment.
 */
export async function repayment(
  transfer: Transfer,
  expenses: readonly Expense[],
  date: string,
): Promise<Expense> {
  // Other currencies have nothing to do with this debt.
  const list = expenses
    .filter((item) => item.currency === transfer.currency)
    .map((item) => `${item.id}:${item.amount}`)
    .sort();
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      transfer.from,
      transfer.to,
      transfer.currency,
      transfer.amount,
      list,
    ]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const id = [...hash.slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return {
    id: `repaid-${id}`,
    title: "Возврат долга",
    amount: transfer.amount,
    currency: transfer.currency,
    paidBy: transfer.from,
    splitAmong: [transfer.to],
    date,
    kind: "repayment",
  };
}

export function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency,
      maximumFractionDigits: minor % 100 ? 2 : 0,
      minimumFractionDigits: minor % 100 ? 2 : 0,
    }).format(minor / 100);
  } catch {
    return `${amountInput(minor)} ${currency}`;
  }
}

/** "500 € · 120 ₼": every currency on its own. */
export function formatSums(sums: readonly Money[]): string {
  return sums.map((sum) => formatMoney(sum.amount, sum.currency)).join(" · ");
}
