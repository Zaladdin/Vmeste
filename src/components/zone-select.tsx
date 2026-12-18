"use client";
import { useState } from "react";
import { zoneOptions } from "@/lib/time-zones";

type Props = {
  name?: string;
  /** Zones that must stay in the list, such as the trip's own. */
  inUse: string[];
  required?: boolean;
} & (
  | { defaultValue: string; value?: never; onChange?: never }
  | { value: string; onChange: (zone: string) => void; defaultValue?: never }
);

/** A time zone picker labelled by city and offset, e.g. "Рим (UTC+1)". */
export function ZoneSelect({
  name,
  inUse,
  required = true,
  defaultValue,
  value,
  onChange,
}: Props) {
  const [options] = useState(() =>
    zoneOptions([defaultValue ?? value ?? "", ...inUse]),
  );
  const known = options.some(
    (option) => option.value === (value ?? defaultValue),
  );
  return (
    <select
      name={name}
      required={required}
      {...(onChange
        ? {
            value: known ? value : "",
            onChange: (event) => onChange(event.target.value),
          }
        : { defaultValue: known ? defaultValue : "" })}
    >
      {!known || !required ? <option value="">Выберите пояс</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
