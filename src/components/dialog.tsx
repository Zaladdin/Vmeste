"use client";
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { registerDialog } from "@/lib/open-dialogs";
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
  dirty = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  /** Unsaved input: ignore backdrop taps and confirm before closing. */
  dirty?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const closed = registerDialog();
    return () => {
      dialog.close();
      closed();
    };
  }, []);
  function requestClose() {
    if (dirty) setConfirming(true);
    else onClose();
  }
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "dialog-wide" : ""}`}
      onCancel={(event) => {
        // A file picker inside that was closed without a choice says the same.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (dirty || event.target !== ref.current) return;
        const rect = ref.current!.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={requestClose}
          aria-label="Закрыть"
        >
          <X size={20} />
        </button>
      </div>
      {confirming ? (
        <div className="confirm-inline" role="alert">
          <p>Закрыть без сохранения? Введённые данные пропадут.</p>
          <button type="button" className="button danger" onClick={onClose}>
            Закрыть
          </button>
          <button
            type="button"
            className="button secondary"
            autoFocus
            onClick={() => setConfirming(false)}
          >
            Продолжить
          </button>
        </div>
      ) : null}
      {children}
    </dialog>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}
export function FormError({ message }: { message: string }) {
  return message ? (
    <p className="form-error" role="alert">
      {message}
    </p>
  ) : null;
}
