/**
 * An invite link this person opened but has not answered yet. It must survive
 * registration: a page reload, Google sign-in, and confirming the email in
 * another browser (then the code comes back with the new account).
 */
import { inviteCodeFrom, joinValue } from "./room-invite";

const PENDING_KEY = "vmeste-pending-invite";
const ANSWERED_KEY = "vmeste-answered-invite";
const MAX_ANSWERED = 20;
const PENDING_DAYS = 7;
const DAY_MS = 86_400_000;
/** Account metadata field that carries the code through email confirmation. */
export const ACCOUNT_INVITE = "vmeste_invite";
/** The opened link had no usable code (cut off by a messenger, for example). */
export const BROKEN_INVITE = "broken";

let current: string | null = null;
const listeners = new Set<() => void>();

function set(value: string | null): void {
  current = value;
  listeners.forEach((listener) => listener());
}
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the invite lives until this page is closed.
  }
}

function savedInvite(now: number): string | null {
  const [code, savedAt] = (read(PENDING_KEY) ?? "").split("|");
  const age = now - Number(savedAt);
  if (!code || !(age >= 0 && age < PENDING_DAYS * DAY_MS)) return null;
  return inviteCodeFrom(code);
}

/** Take the code out of the address bar, so it is not shared or reopened. */
export function takeInviteFromAddress(now: number = Date.now()): void {
  const value = joinValue(location.hash);
  if (value === null || !location.hash) {
    set(savedInvite(now) ?? current);
    return;
  }
  history.replaceState(history.state, "", location.pathname + location.search);
  const code = inviteCodeFrom(value);
  if (code) write(PENDING_KEY, `${code}|${now}`);
  set(code ?? BROKEN_INVITE);
}

/**
 * Not now: ask again next time the app is opened. A cut-off link is gone for
 * good, so the whole invite that was waiting before it comes back.
 */
export function hideInvite(now: number = Date.now()): void {
  set(current === BROKEN_INVITE ? savedInvite(now) : null);
}

const answeredInvites = (): string[] =>
  (read(ANSWERED_KEY) ?? "").split(" ").filter(Boolean);

/** The person joined or declined: never ask about this code again. */
export function answerInvite(code: string): void {
  if (code === BROKEN_INVITE) return;
  const others = answeredInvites().filter((item) => item !== code);
  write(ANSWERED_KEY, [...others, code].slice(-MAX_ANSWERED).join(" "));
  // Another invite may still be waiting: leave it alone.
  if (read(PENDING_KEY)?.startsWith(`${code}|`)) write(PENDING_KEY, null);
}

/** The invite code this account was registered with. */
export function carriedInvite(metadata: unknown): string | null {
  const value =
    typeof metadata === "object" && metadata !== null
      ? (metadata as Record<string, unknown>)[ACCOUNT_INVITE]
      : undefined;
  return typeof value === "string" ? inviteCodeFrom(value) : null;
}
/** The same, unless it was already answered on this device. */
export function accountInvite(metadata: unknown): string | null {
  const code = carriedInvite(metadata);
  return code && !answeredInvites().includes(code) ? code : null;
}

export function subscribeInvite(listener: () => void): () => void {
  listeners.add(listener);
  const onHash = () => takeInviteFromAddress();
  window.addEventListener("hashchange", onHash);
  takeInviteFromAddress();
  return () => {
    listeners.delete(listener);
    window.removeEventListener("hashchange", onHash);
  };
}
export const pendingInvite = (): string | null => current;
