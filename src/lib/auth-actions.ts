import type { SupabaseClient } from "@supabase/supabase-js";

/** Supabase accepts passwords from 6 characters; the app asks for 8. */
export const MIN_PASSWORD_LENGTH = 8;

type Auth = Pick<
  SupabaseClient["auth"],
  "resetPasswordForEmail" | "updateUser" | "signInWithOAuth"
>;

/** Where Supabase sends the person back: this page, without hash or query. */
export function returnUrl(): string {
  return new URL(location.pathname, location.origin).href;
}

/** Friendly Russian text for Supabase auth error codes. */
export function authErrorText(code: string | undefined): string {
  switch (code) {
    case "email_not_confirmed":
      return "Подтвердите адрес по письму, затем войдите.";
    case "invalid_credentials":
      return "Проверьте адрес и пароль.";
    case "weak_password":
      return "Используйте более длинный пароль.";
    case "same_password":
      return "Новый пароль совпадает со старым. Придумайте другой.";
    case "over_email_send_rate_limit":
      return "Сервис исчерпал лимит писем. Повторные нажатия не помогут: попробуйте позже.";
    case "email_address_not_authorized":
      return "Отправка писем на этот адрес пока недоступна. Сообщите организатору, чтобы он подключил почту.";
    case "over_request_rate_limit":
      return "Слишком много попыток. Подождите немного и попробуйте снова.";
    case "session_not_found":
    case "session_expired":
      return "Ссылка устарела. Запросите новое письмо для сброса пароля.";
    default:
      return "Не удалось выполнить действие. Проверьте данные и подключение.";
  }
}

/**
 * Send the password reset email. The answer is the same whether or not the
 * address has an account, so the form never reveals who is registered.
 */
export async function requestPasswordReset(
  auth: Auth,
  email: string,
): Promise<void> {
  const { error } = await auth.resetPasswordForEmail(email.trim(), {
    redirectTo: returnUrl(),
  });
  if (error && error.code !== "user_not_found")
    throw new Error(authErrorText(error.code));
}

/** Set a new password for the session opened by the reset link. */
export async function setNewPassword(
  auth: Auth,
  password: string,
  repeat: string,
): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new Error(`Пароль — не короче ${MIN_PASSWORD_LENGTH} символов.`);
  if (password !== repeat) throw new Error("Пароли не совпадают.");
  const { error } = await auth.updateUser({ password });
  if (error) throw new Error(authErrorText(error.code));
}

/** Services a person can sign in with instead of a password. */
export type SocialService = "google" | "yandex";

export const SOCIAL_SERVICES: Record<
  SocialService,
  { provider: "google" | "custom:yandex"; title: string; mark: string }
> = {
  google: { provider: "google", title: "Google", mark: "G" },
  yandex: { provider: "custom:yandex", title: "Яндекс", mark: "Я" },
};

/** Leave for the service's sign-in page; Supabase brings the person back. */
export async function signInWithService(
  auth: Auth,
  service: SocialService,
): Promise<void> {
  const { error } = await auth.signInWithOAuth({
    provider: SOCIAL_SERVICES[service].provider,
    options: { redirectTo: returnUrl() },
  });
  if (error) throw new Error(authErrorText(error.code));
}

/** Whether the project has Google sign-in switched on (public settings). */
export function googleEnabled(settings: unknown): boolean {
  if (typeof settings !== "object" || settings === null) return false;
  const external = (settings as { external?: unknown }).external;
  return (
    typeof external === "object" &&
    external !== null &&
    (external as Record<string, unknown>).google === true
  );
}

/** A reset link opened this page (implicit flow puts it in the hash). */
export function isRecoveryLink(hash: string): boolean {
  return new URLSearchParams(hash.replace(/^#/, "")).get("type") === "recovery";
}

/**
 * Why a sign-in page or a letter's link sent the person back without a
 * session. Supabase puts the reason in the address; empty when there is none.
 */
export function returnErrorText(link: {
  hash: string;
  search: string;
}): string {
  const hash = new URLSearchParams(link.hash.replace(/^#/, ""));
  const params = hash.has("error") ? hash : new URLSearchParams(link.search);
  const reason = params.get("error");
  if (!reason) return "";
  const details = params.get("error_description") ?? "";
  if (params.get("error_code") === "otp_expired")
    return "Ссылка из письма устарела или уже использована. Попробуйте войти или запросите новое письмо.";
  if (/user email from external provider/i.test(details))
    return "Не удалось получить адрес почты от сервиса. Для входа через Яндекс нужен адрес Яндекс Почты. Попробуйте ещё раз или войдите другим способом.";
  if (reason === "access_denied")
    return "Вход отменён или не разрешён. Попробуйте ещё раз или войдите другим способом.";
  return "Не удалось войти через этот сервис. Попробуйте ещё раз или войдите другим способом.";
}
