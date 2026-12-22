"use client";
import { useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { formatDate } from "@/lib/model";
import { countOf } from "@/lib/plural";
import { TRASH_DAYS, type TrashEntry } from "@/lib/trip-trash";
import { useAccountStorage } from "./account-storage";
import { Dialog, FormError } from "./dialog";

const DAY_MS = 86_400_000;
const DAY_WORDS = { one: "день", few: "дня", many: "дней" };
const FILE_WORDS = { one: "файл", few: "файла", many: "файлов" };

function daysLeft(entry: TrashEntry): number {
  const passed = Math.floor((Date.now() - entry.deletedAt) / DAY_MS);
  return Math.max(1, TRASH_DAYS - passed);
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Не получилось. Попробуйте ещё раз.";

/** Trips deleted on this device or by sync, with a way back. */
export function TrashDialog({
  busy,
  onRestore,
  onClose,
}: {
  busy: boolean;
  onRestore: (key: string) => Promise<void>;
  onClose: () => void;
}) {
  const { listTrash, deleteFromTrash } = useAccountStorage();
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    listTrash().then(
      (items) => {
        if (active) setEntries(items);
      },
      (failure: unknown) => {
        if (active) setError(messageOf(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [listTrash]);
  async function restore(key: string) {
    setError("");
    try {
      await onRestore(key);
    } catch (failure) {
      setError(messageOf(failure));
    }
  }
  async function forget(key: string) {
    setError("");
    try {
      await deleteFromTrash(key);
      setEntries(await listTrash());
      setConfirm(null);
    } catch (failure) {
      setError(messageOf(failure));
    }
  }
  return (
    <Dialog title="Недавно удалённые" onClose={onClose}>
      <p className="muted">
        Удалённые поездки с файлами хранятся на этом устройстве {TRASH_DAYS}{" "}
        дней, потом стираются.
      </p>
      <FormError message={error} />
      {entries?.length === 0 ? (
        <p className="empty-note">Здесь пусто.</p>
      ) : null}
      <ul className="trash-list">
        {entries?.map((entry) => (
          <li key={entry.key}>
            <div className="trash-trip">
              <strong>{entry.title}</strong>
              <small>
                {formatDate(entry.startDate)} — {formatDate(entry.endDate)}
                {entry.documents
                  ? ` · ${countOf(entry.documents, FILE_WORDS)}`
                  : ""}
                {` · ещё ${countOf(daysLeft(entry), DAY_WORDS)}`}
              </small>
            </div>
            {confirm === entry.key ? (
              <div className="confirm-inline" role="alert">
                <p>Стереть поездку и её файлы? Вернуть их будет нельзя.</p>
                <button
                  className="button danger"
                  onClick={() => void forget(entry.key)}
                >
                  Стереть
                </button>
                <button
                  className="button secondary"
                  onClick={() => setConfirm(null)}
                >
                  Оставить
                </button>
              </div>
            ) : (
              <div className="trash-actions">
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => void restore(entry.key)}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Вернуть
                </button>
                <button
                  className="icon-button"
                  disabled={busy}
                  aria-label={`Стереть навсегда: ${entry.title}`}
                  onClick={() => setConfirm(entry.key)}
                >
                  <Trash2 size={17} aria-hidden="true" />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
