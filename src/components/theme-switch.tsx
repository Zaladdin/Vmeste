"use client";
import { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { applyTheme, readTheme, type ThemeChoice } from "@/lib/theme";

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: "system", label: "Как на устройстве", Icon: Monitor },
  { value: "light", label: "Светлая", Icon: Sun },
  { value: "dark", label: "Тёмная", Icon: Moon },
];

/** Theme picker for the account menu; the choice is kept on this device. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  return (
    <fieldset className="theme-switch">
      <legend>Тема оформления</legend>
      <div role="radiogroup" aria-label="Тема оформления">
        {OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            className={theme === value ? "active" : ""}
            onClick={() => {
              applyTheme(value);
              setTheme(value);
            }}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
