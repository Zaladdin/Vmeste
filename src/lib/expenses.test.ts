import { describe, expect, it } from "vitest";
import {
  amountInput,
  balances,
  formatMoney,
  parseAmount,
  settleUp,
  splitShares,
  totals,
  type Expense,
} from "./expenses";

const expense = (patch: Partial<Expense>): Expense => ({
  id: crypto.randomUUID(),
  title: "Ужин",
  amount: 9000,
  currency: "TRY",
  paidBy: "me",
  splitAmong: ["me", "anna", "max"],
  date: "2027-05-10",
  ...patch,
});

describe("shares and balances", () => {
  it("splits equally and never loses a cent", () => {
    expect(splitShares(1000, 3)).toEqual([334, 333, 333]);
    expect(splitShares(900, 3)).toEqual([300, 300, 300]);
    expect(splitShares(1, 2).reduce((a, b) => a + b)).toBe(1);
  });
  it("tracks who is owed per currency without converting", () => {
    const result = balances([
      expense({}),
      expense({
        amount: 3000,
        currency: "EUR",
        paidBy: "anna",
        splitAmong: ["me", "anna"],
      }),
    ]);
    expect(Object.fromEntries(result.get("TRY")!)).toEqual({
      me: 6000,
      anna: -3000,
      max: -3000,
    });
    expect(Object.fromEntries(result.get("EUR")!)).toEqual({
      anna: 1500,
      me: -1500,
    });
  });
});

describe("settle up", () => {
  it("lists who pays whom, per currency", () => {
    const transfers = settleUp([
      expense({}),
      expense({
        amount: 3000,
        paidBy: "anna",
        splitAmong: ["me", "anna", "max"],
      }),
    ]);
    // Each share is 4000: me paid 9000 (+5000), anna 3000 (-1000), max 0 (-4000).
    expect(transfers).toEqual([
      { from: "max", to: "me", amount: 4000, currency: "TRY" },
      { from: "anna", to: "me", amount: 1000, currency: "TRY" },
    ]);
  });
  it("needs no transfers when everyone paid their share", () => {
    expect(
      settleUp([
        expense({ amount: 1000, paidBy: "me", splitAmong: ["me", "anna"] }),
        expense({ amount: 1000, paidBy: "anna", splitAmong: ["me", "anna"] }),
      ]),
    ).toEqual([]);
  });
  it("sums totals per currency", () => {
    expect(
      totals([
        expense({ amount: 500, currency: "EUR" }),
        expense({ amount: 9000 }),
        expense({ amount: 700, currency: "EUR" }),
      ]),
    ).toEqual([
      { currency: "TRY", amount: 9000 },
      { currency: "EUR", amount: 1200 },
    ]);
  });
});

describe("amount input", () => {
  it("parses common ways to type money", () => {
    expect(parseAmount("12,50")).toBe(1250);
    expect(parseAmount("12.5")).toBe(1250);
    expect(parseAmount("1 250")).toBe(125000);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("12,345")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
  });
  it("round-trips to an editable string and formats money", () => {
    expect(amountInput(1250)).toBe("12,50");
    expect(amountInput(1200)).toBe("12");
    expect(formatMoney(125000, "EUR")).toMatch(/1\s?250\s€/);
    expect(formatMoney(1250, "XYZ")).toMatch(/12,50/);
  });
});
