"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  CLOUD_CONFIGURED,
  customProviderEnabled,
  fetchAuthSettings,
  getCloudClient,
} from "@/lib/cloud-client";
import {
  authErrorText,
  googleEnabled,
  isRecoveryLink,
  requestPasswordReset,
  returnErrorText,
  returnUrl,
  signInWithService,
  SOCIAL_SERVICES,
  type SocialService,
} from "@/lib/auth-actions";
import { endSharing } from "@/lib/location-sharing";
import { ACCOUNT_INVITE } from "@/lib/pending-invite";
import { CopyValue } from "./copy-value";

export function useCloudAccount() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(CLOUD_CONFIGURED);
  const [error, setError] = useState("");
  /** Google, Yandex or a letter's link sent the person back without a session. */
  const [returnError, setReturnError] = useState("");
  /** Opened from a password reset email: a new password must be set first. */
  const [recovery, setRecovery] = useState(false);
  /** Grows when the saved session is dropped, even if none was live. */
  const [signOuts, setSignOuts] = useState(0);
  useEffect(() => {
    // Read before the SDK consumes and clears the link.
    if (isRecoveryLink(location.hash)) setRecovery(true);
    const failedReturn = returnErrorText(location);
    if (failedReturn) setReturnError(failedReturn);
    const sdk = getCloudClient();
    if (!sdk) return;
    let active = true,
      version = 0;
    const {
      data: { subscription },
    } = sdk.auth.onAuthStateChange((event, current) => {
      version++;
      if (active) {
        if (event === "SIGNED_IN") setReturnError("");
        if (event === "PASSWORD_RECOVERY") setRecovery(true);
        if (event === "SIGNED_OUT") {
          setRecovery(false);
          setSignOuts((count) => count + 1);
        }
        setSession(current);
        setLoading(false);
        setError("");
      }
    });
    sdk.auth
      .getSession()
      .then(({ data, error: failure }) => {
        // The SDK has read the address: a reload must not repeat the error.
        if (failedReturn) history.replaceState(null, "", returnUrl());
        if (!active || version) return;
        setSession(data.session);
        setLoading(false);
        if (failure) setError("Не удалось восстановить вход. Войдите ещё раз.");
      })
      .catch(() => {
        if (active) {
          setLoading(false);
          setError(
            "Не удалось проверить вход. Проверьте подключение к интернету.",
          );
        }
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  return {
    session,
    loading,
    error: error || returnError,
    /** The person moved on: the old reason must not sit next to a new answer. */
    forgetReturnError: () => setReturnError(""),
    configured: CLOUD_CONFIGURED,
    recovery,
    signOuts,
    finishRecovery: () => setRecovery(false),
  };
}

/** A slow network must not keep the person signed in. */
const STOP_PLACE_MS = 4000;
/** False when the server has not confirmed that nobody sees the person. */
function stopShowingPlace(userId: string): Promise<boolean> {
  return Promise.race([
    endSharing(userId).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), STOP_PLACE_MS),
    ),
  ]);
}

const NO_SERVICES: SocialService[] = [];
/** Only the services switched on in the Supabase project are offered. */
function useSocialServices(enabled: boolean): SocialService[] {
  const [services, setServices] = useState(NO_SERVICES);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.all([
      fetchAuthSettings().then(googleEnabled),
      customProviderEnabled("custom:yandex"),
    ]).then(([google, yandex]) => {
      if (active)
        setServices([
          ...(google ? (["google"] as const) : []),
          ...(yandex ? (["yandex"] as const) : []),
        ]);
    });
    return () => {
      active = false;
    };
  }, [enabled]);
  return services;
}

export function CloudAccount({
  account,
  disabled,
  purpose = "recognition",
  compact = false,
  invite,
  startWith = "signin",
}: {
  account: ReturnType<typeof useCloudAccount>;
  disabled: boolean;
  purpose?: "app" | "recognition";
  compact?: boolean;
  /** Invite code to answer after registration, even in another browser. */
  invite?: string;
  startWith?: "signin" | "signup";
}) {
  const [mode, setMode] = useState<"signin" | "signup" | "reset">(startWith);
  const services = useSocialServices(
    account.configured && !compact && !account.session,
  );
  const [email, setEmail] = useState("");
  // The password stays only in the input itself (uncontrolled): React would
  // otherwise mirror it into the value attribute of the page's HTML.
  const passwordInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [letterSent, setLetterSent] = useState(false);
  const [error, setError] = useState("");
  const help = useId();
  // "Back" from Google or Yandex can restore this page exactly as it was left.
  useEffect(() => {
    const wake = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", wake);
    return () => window.removeEventListener("pageshow", wake);
  }, []);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const sdk = getCloudClient();
    if (!sdk || busy) return;
    setBusy(true);
    setError("");
    account.forgetReturnError();
    setNotice("");
    try {
      if (mode === "reset") {
        await requestPasswordReset(sdk.auth, email);
        setNotice(
          "Если аккаунт с этим адресом есть, мы отправили письмо со ссылкой для нового пароля. Откройте её на этом устройстве.",
        );
        return;
      }
      const password = passwordInput.current?.value ?? "";
      const response =
        mode === "signin"
          ? await sdk.auth.signInWithPassword({ email: email.trim(), password })
          : await sdk.auth.signUp({
              email: email.trim(),
              password,
              options: {
                emailRedirectTo: returnUrl(),
                ...(invite ? { data: { [ACCOUNT_INVITE]: invite } } : {}),
              },
            });
      if (response.error) throw new Error(authErrorText(response.error.code));
      if (passwordInput.current) passwordInput.current.value = "";
      if (mode === "signup" && !response.data.session) {
        setLetterSent(true);
        setNotice(
          invite
            ? "Проверьте почту и подтвердите адрес по ссылке из письма. После входа мы сразу покажем приглашение."
            : "Проверьте почту: подтвердите адрес по ссылке из письма, затем войдите здесь.",
        );
      }
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Не удалось войти. Попробуйте ещё раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function startService(service: SocialService) {
    const sdk = getCloudClient();
    if (!sdk || busy) return;
    setBusy(true);
    setError("");
    account.forgetReturnError();
    try {
      await signInWithService(sdk.auth, service);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Не удалось войти.",
      );
      setBusy(false);
    }
  }
  function switchMode(next: typeof mode) {
    setMode(next);
    setLetterSent(false);
    setError("");
    account.forgetReturnError();
    setNotice("");
  }
  /** Told once that the place stays visible: the next tap signs out anyway. */
  const [placeWarned, setPlaceWarned] = useState(false);
  async function signOut() {
    const sdk = getCloudClient();
    if (!sdk || busy) return;
    setBusy(true);
    setError("");
    try {
      if (
        account.session &&
        !(await stopShowingPlace(account.session.user.id)) &&
        !placeWarned
      ) {
        setPlaceWarned(true);
        throw new Error(
          "Нет связи: друзья пока видят ваше последнее место, до конца выбранного срока. Дождитесь интернета или нажмите «Выйти» ещё раз.",
        );
      }
      const { error: failure } = await sdk.auth.signOut({ scope: "local" });
      if (failure) throw new Error("Не удалось выйти. Попробуйте ещё раз.");
      setNotice("");
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Не удалось выйти.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (compact)
    return (
      <section className="account-toolbar" aria-label="Ваш аккаунт">
        <span>{account.session?.user.email ?? "Ваш аккаунт"}</span>
        {account.session ? (
          <CopyValue label="Мой ID" value={account.session.user.id} />
        ) : null}
        <button
          className="button secondary"
          disabled={disabled || busy || !account.session}
          onClick={() => void signOut()}
        >
          Выйти
        </button>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    );
  if (!account.configured)
    return (
      <p className="muted cloud-setup-note">
        Вход в приложение пока не настроен. Попробуйте позже.
      </p>
    );
  return (
    <section
      className="cloud-account"
      aria-label={
        purpose === "app" ? "Вход в приложение" : "Облачное распознавание"
      }
    >
      {purpose === "app" ? (
        <h2>Вход в приложение</h2>
      ) : (
        <h3>Облачное распознавание</h3>
      )}
      <p id={help}>
        {purpose === "app" ? (
          "Поездки и документы сохраняются отдельно для вашего аккаунта в браузере этого устройства."
        ) : (
          <>
            Документ для распознавания отправляется в закрытое хранилище вашего
            аккаунта и обрабатывается на вашем компьютере или сервере, где
            выполнен вход в тот же аккаунт. Пока он выключен, документ ждёт.
          </>
        )}
      </p>
      {account.loading ? (
        <p role="status">Проверяем вход…</p>
      ) : account.session ? (
        <div className="cloud-account-signed-in">
          <span>Вход: {account.session.user.email ?? "ваш аккаунт"}</span>
          <button
            className="button secondary"
            disabled={disabled || busy}
            onClick={() => void signOut()}
          >
            Выйти
          </button>
        </div>
      ) : (
        <>
          {services.length && mode !== "reset" ? (
            <div className="auth-services">
              {services.map((service) => (
                <button
                  key={service}
                  type="button"
                  className="button secondary"
                  disabled={disabled || busy}
                  onClick={() => void startService(service)}
                >
                  <span
                    className={`auth-service-mark ${service}`}
                    aria-hidden="true"
                  >
                    {SOCIAL_SERVICES[service].mark}
                  </span>
                  Войти через {SOCIAL_SERVICES[service].title}
                </button>
              ))}
              <p className="auth-services-hint">
                Письмо и пароль не нужны. Если аккаунт уже есть, выбирайте
                сервис с тем же адресом почты: с другим откроется новый аккаунт
                без ваших поездок.
              </p>
              <p className="auth-divider">
                <span>или по почте</span>
              </p>
            </div>
          ) : null}
          <form
            onSubmit={(event) => void submit(event)}
            aria-describedby={help}
          >
            {mode === "reset" ? (
              <p className="auth-reset-hint">
                Укажите адрес аккаунта — пришлём ссылку, по которой можно задать
                новый пароль.
              </p>
            ) : null}
            <label>
              Электронная почта
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
                maxLength={254}
                disabled={disabled || busy}
              />
            </label>
            {mode !== "reset" ? (
              <label>
                Пароль
                <input
                  type="password"
                  ref={passwordInput}
                  name="password"
                  autoComplete={
                    mode === "signup" ? "new-password" : "current-password"
                  }
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  maxLength={128}
                  disabled={disabled || busy}
                />
              </label>
            ) : null}
            {mode === "signin" ? (
              <button
                className="text-button auth-forgot"
                type="button"
                disabled={disabled || busy}
                onClick={() => switchMode("reset")}
              >
                Забыли пароль?
              </button>
            ) : null}
            <button className="button primary" disabled={disabled || busy}>
              {busy
                ? "Подождите…"
                : mode === "signin"
                  ? "Войти"
                  : mode === "signup"
                    ? "Создать аккаунт"
                    : "Отправить ссылку"}
            </button>
            <button
              className="text-button"
              type="button"
              disabled={disabled || busy}
              onClick={() =>
                switchMode(mode === "signin" ? "signup" : "signin")
              }
            >
              {mode === "signin"
                ? "Нет аккаунта? Зарегистрироваться"
                : mode === "signup"
                  ? "Уже есть аккаунт? Войти"
                  : "Вспомнили пароль? Войти"}
            </button>
          </form>
        </>
      )}
      {notice ? <p role="status">{notice}</p> : null}
      {letterSent ? (
        <p className="muted">
          Письма нет? Возможно, аккаунт с этим адресом уже есть.{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => switchMode("signin")}
          >
            Войти
          </button>
          {services.length
            ? " Или выберите быстрый вход выше: письмо для него не нужно."
            : null}
        </p>
      ) : null}
      {error || account.error ? (
        <p className="form-error" role="alert">
          {error || account.error}
        </p>
      ) : null}
    </section>
  );
}
