import { amountInput, currencyOptions, type Money } from "@/lib/expenses";
import type { TripEvent } from "@/lib/model";
import { Field } from "./dialog";

const HINTS: Record<TripEvent["kind"], string> = {
  flight:
    "За всех пассажиров. Если билет туда и обратно, укажите всю сумму у одного перелёта.",
  transport:
    "За всех пассажиров. Если билет туда и обратно, укажите всю сумму у одной поездки.",
  stay: "За всё время и за всех гостей.",
  activity: "Необязательно. За всех, кто идёт.",
};

/** Price and currency inputs; read them back with `priceFromForm`. */
export function PriceFields({
  kind,
  price,
  currency,
}: {
  kind: TripEvent["kind"];
  price?: Money;
  /** Offered while there is no price. */
  currency: string;
}) {
  const current = price?.currency ?? currency;
  return (
    <div className="form-grid">
      <Field label="Цена" hint={HINTS[kind]}>
        <input
          name="price"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={price ? amountInput(price.amount) : ""}
          placeholder="0,00"
        />
      </Field>
      <Field label="Валюта">
        <select name="currency" defaultValue={current}>
          {currencyOptions(current).map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}
