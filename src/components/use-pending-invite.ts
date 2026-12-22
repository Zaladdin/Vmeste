"use client";
import { useState, useSyncExternalStore } from "react";
import type { User } from "@supabase/supabase-js";
import { getCloudClient } from "@/lib/cloud-client";
import {
  ACCOUNT_INVITE,
  accountInvite,
  answerInvite,
  BROKEN_INVITE,
  carriedInvite,
  hideInvite,
  pendingInvite,
  subscribeInvite,
} from "@/lib/pending-invite";

/** The invite link opened in this browser, if it still waits for an answer. */
export function useOpenedInvite(): string | null {
  return useSyncExternalStore(subscribeInvite, pendingInvite, () => null);
}

/** The invite to show in the workspace; hiding it keeps it for next time. */
export function useInviteToAnswer(user: User | undefined) {
  const opened = useOpenedInvite();
  const [closed, setClosed] = useState<string[]>([]);
  /** Answered, but its dialog is still open: "is this you?", "open plan". */
  const [settled, setSettled] = useState<string | null>(null);
  const metadata: unknown = user?.user_metadata;
  const carried = accountInvite(metadata);
  // Opening the link again shows it even if it was closed before.
  const shown =
    opened ??
    settled ??
    (carried && !closed.includes(carried) ? carried : null);

  /** Joined with this code or declined it: never ask again. */
  function settle(code: string) {
    if (code === shown) setSettled(code);
    answerInvite(code);
    if (carriedInvite(metadata) !== code) return;
    // Clean-up only: the answer is already remembered on this device.
    void getCloudClient()
      ?.auth.updateUser({ data: { [ACCOUNT_INVITE]: null } })
      .catch(() => undefined);
  }
  function hide() {
    // One question at a time: an older invite waits for the next start.
    if (shown !== BROKEN_INVITE && carried)
      setClosed((current) => [...current, carried]);
    setSettled(null);
    hideInvite();
  }
  function decline() {
    if (shown) settle(shown);
    hide();
  }
  return {
    code: shown === BROKEN_INVITE ? null : shown,
    broken: shown === BROKEN_INVITE,
    waiting: shown !== null,
    settle,
    hide,
    decline,
  };
}
