import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { AUTH_STORAGE_KEY, getCloudClient } from "./cloud-client";

/** How the local workspace was unlocked. */
export type AppAccessMode = "verified" | "offline";

/** Account confirmed online on this device; only its local data may open offline. */
const VERIFIED_USER_KEY = "vmeste-verified-user";
const OFFLINE_FIRST_SIGNIN =
  "Нет связи с сервером входа. Для первого входа на этом устройстве нужен интернет.";

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function rememberVerifiedUser(userId: string): void {
  try {
    localStorage.setItem(VERIFIED_USER_KEY, userId);
  } catch {
    // Storage blocked: offline opening is simply unavailable.
  }
}

export function forgetVerifiedUser(): void {
  try {
    localStorage.removeItem(VERIFIED_USER_KEY);
  } catch {
    // Nothing to forget when storage is blocked.
  }
}

function verifiedHere(userId: string): boolean {
  return readItem(VERIFIED_USER_KEY) === userId;
}

/**
 * The account whose local data may be opened without a live session:
 * confirmed online before and still signed in (Supabase keeps the saved
 * session when a refresh fails for lack of network and removes it on sign-out
 * or a rejected refresh token).
 */
export function storedOfflineUser(): string | null {
  const verified = readItem(VERIFIED_USER_KEY);
  const raw = readItem(AUTH_STORAGE_KEY);
  if (!verified || !raw) return null;
  try {
    const saved: unknown = JSON.parse(raw);
    const id =
      typeof saved === "object" && saved !== null && "user" in saved
        ? (saved.user as { id?: unknown } | null)?.id
        : undefined;
    return id === verified ? verified : null;
  } catch {
    return null;
  }
}

function offlineOrThrow(userId: string): AppAccessMode {
  if (verifiedHere(userId)) return "offline";
  throw new Error(OFFLINE_FIRST_SIGNIN);
}

export function browserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/**
 * Verify the session with Supabase before mounting the local workspace.
 * Without network, a user already verified on this device opens offline;
 * a session the server rejects never opens.
 */
export async function checkAppUser(
  token: string,
  userId: string,
  online: boolean = browserOnline(),
): Promise<AppAccessMode> {
  const client = getCloudClient();
  if (!client) throw new Error("Вход в приложение пока не настроен.");
  if (!online) return offlineOrThrow(userId);
  let response: Awaited<ReturnType<typeof client.auth.getUser>>;
  try {
    response = await client.auth.getUser(token);
  } catch {
    return offlineOrThrow(userId);
  }
  const { data, error } = response;
  if (error && isAuthRetryableFetchError(error)) return offlineOrThrow(userId);
  if (error || !data.user || data.user.id !== userId) {
    forgetVerifiedUser();
    throw new Error("Не удалось подтвердить вход. Войдите ещё раз.");
  }
  rememberVerifiedUser(userId);
  return "verified";
}
