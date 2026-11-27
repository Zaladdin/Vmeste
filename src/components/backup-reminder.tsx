"use client";
import { ShieldAlert } from "lucide-react";
import type { BackupState } from "@/lib/backup-reminder";

/**
 * Banner in the plan when the trip is close and its data has no recent full
 * backup. Everything lives only in this browser, so this is the safety net.
 */
export function BackupReminder({
  state,
  busy,
  onBackup,
  onLater,
}: {
  state: BackupState;
  busy: boolean;
  onBackup: () => void;
  onLater: () => void;
}) {
  if (!state.urgent) return null;
  return (
    <section className="backup-reminder" aria-label="Резервная копия">
      <ShieldAlert size={20} aria-hidden="true" />
      <div>
        <p>
          <strong>{state.text}</strong> Поездка и документы хранятся только в
          этом браузере — сохраните копию перед дорогой.
        </p>
        <div className="backup-reminder-actions">
          <button
            type="button"
            className="button primary"
            onClick={onBackup}
            disabled={busy}
          >
            Сделать копию
          </button>
          <button type="button" className="text-button" onClick={onLater}>
            Позже
          </button>
        </div>
      </div>
    </section>
  );
}
