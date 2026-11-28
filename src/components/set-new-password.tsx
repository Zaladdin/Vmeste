"use client";
import { useState, type FormEvent } from "react";
import { getCloudClient } from "@/lib/cloud-client";
import { MIN_PASSWORD_LENGTH, setNewPassword } from "@/lib/auth-actions";

/** Shown after opening a password reset link, before the trips open. */
export function SetNewPassword({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Uncontrolled fields: the password is never mirrored into page HTML.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    const repeat = String(data.get("repeat") ?? "");
    const sdk = getCloudClient();
    if (!sdk || busy) return;
    setBusy(true);
    setError("");
    try {
      await setNewPassword(sdk.auth, password, repeat);
      form.reset();
      onDone();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Не удалось сохранить пароль.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="cloud-account" aria-label="Новый пароль">
      <h2>Новый пароль</h2>
      <p>
        Придумайте новый пароль для входа. Поездки и документы на этом
        устройстве сохранятся.
      </p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Новый пароль
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={128}
            required
            autoFocus
            disabled={busy}
          />
        </label>
        <label>
          Повторите пароль
          <input
            type="password"
            name="repeat"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={128}
            required
            disabled={busy}
          />
        </label>
        <button className="button primary" disabled={busy}>
          {busy ? "Сохраняем…" : "Сохранить пароль"}
        </button>
      </form>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
