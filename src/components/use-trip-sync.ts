"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Trip } from "@/lib/model";
import type { AccountStorage } from "@/lib/storage";
import { LocalChangedError, syncTrips } from "@/lib/sync";
import { supabaseSyncRemote, SyncNotReadyError } from "@/lib/sync-client";
import {
  PeopleSyncNotReadyError,
  supabasePeopleRemote,
  syncPeople,
} from "@/lib/people-sync";

/** Wait after the last local change before sending it. */
const DEBOUNCE_MS = 1500;
/** Look for changes from other devices this often while the app is open. */
const POLL_MS = 60_000;
/** Try again soon when a local save was in progress. */
const BUSY_RETRY_MS = 3000;

export type SyncStatus =
  | { kind: "off" }
  | { kind: "syncing" }
  | { kind: "ok"; at: number }
  | { kind: "offline" }
  | { kind: "not-ready" }
  | { kind: "error"; message: string };

/**
 * Keep this account's trips in sync across its devices. Runs on open, after
 * local changes (the `trips` list changes), when the app becomes visible or
 * comes back online, and every minute. One round at a time; never while a
 * local save is running.
 */
export function useTripSync({
  userId,
  trips,
  storage,
  saving,
  onChanged,
  onConflicts,
}: {
  userId: string | undefined;
  trips: Trip[];
  storage: Pick<
    AccountStorage,
    | "loadTrips"
    | "applyRemoteTrip"
    | "removeTripIfUnchanged"
    | "getSyncState"
    | "setSyncState"
    | "loadPeopleDirectory"
    | "applyRemotePeople"
    | "getPeopleSyncState"
    | "setPeopleSyncState"
  >;
  saving: RefObject<boolean>;
  onChanged: () => Promise<void>;
  onConflicts: (titles: string[]) => void;
}): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>({ kind: "off" });
  const latest = useRef({ storage, onChanged, onConflicts });
  useEffect(() => {
    latest.current = { storage, onChanged, onConflicts };
  });
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const disabled = useRef(false);
  /** The people_sync migration is missing: trips still sync without it. */
  const peopleDisabled = useRef(false);
  const runRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!userId) {
      setStatus({ kind: "off" });
      return;
    }
    let active = true;
    disabled.current = false;
    peopleDisabled.current = false;
    const remote = supabaseSyncRemote(userId);
    const peopleRemote = supabasePeopleRemote(userId);

    async function run() {
      if (!active || running.current || disabled.current) return;
      if (!navigator.onLine) {
        setStatus({ kind: "offline" });
        return;
      }
      if (saving.current) {
        schedule(BUSY_RETRY_MS);
        return;
      }
      running.current = true;
      setStatus((current) =>
        current.kind === "ok" ? current : { kind: "syncing" },
      );
      const {
        storage: repo,
        onChanged: changed,
        onConflicts: conflicted,
      } = latest.current;
      const round = async () => {
        const result = await syncTrips(
          {
            loadTrips: repo.loadTrips,
            applyRemote: repo.applyRemoteTrip,
            remove: repo.removeTripIfUnchanged,
          },
          remote,
          await repo.getSyncState(),
        );
        // Saved even after an error: it records everything already done.
        await repo.setSyncState(result.state);
        if (result.error === undefined && !peopleDisabled.current) {
          try {
            const people = await syncPeople(
              {
                load: async () => (await repo.loadPeopleDirectory()).directory,
                apply: repo.applyRemotePeople,
              },
              peopleRemote,
              await repo.getPeopleSyncState(),
            );
            await repo.setPeopleSyncState(people.state);
          } catch (failure) {
            if (failure instanceof PeopleSyncNotReadyError)
              peopleDisabled.current = true;
            // A local edit raced the round: the next round merges again.
            else if (!(failure instanceof LocalChangedError))
              return { ...result, error: failure };
          }
        }
        return result;
      };
      try {
        // One round per account across all open tabs of this browser.
        const result =
          typeof navigator.locks?.request === "function"
            ? await navigator.locks.request(
                `vmeste-sync-${userId}`,
                { ifAvailable: true },
                (lock) => (lock ? round() : null),
              )
            : await round();
        if (!active || !result) return;
        if (result.changed) await changed();
        if (result.conflicts.length) conflicted(result.conflicts);
        if (result.error !== undefined) throw result.error;
        setStatus({ kind: "ok", at: Date.now() });
      } catch (error) {
        if (!active) return;
        if (error instanceof SyncNotReadyError) {
          disabled.current = true;
          setStatus({ kind: "not-ready" });
        } else if (!navigator.onLine) setStatus({ kind: "offline" });
        else
          setStatus({
            kind: "error",
            message:
              error instanceof Error
                ? error.message
                : "Не удалось синхронизировать поездки.",
          });
      } finally {
        running.current = false;
      }
    }
    function schedule(delay: number) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void run(), delay);
    }
    runRef.current = () => schedule(DEBOUNCE_MS);

    void run();
    const poll = setInterval(() => void run(), POLL_MS);
    const wake = () => {
      if (document.visibilityState === "visible") void run();
    };
    const online = () => void run();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", online);
    return () => {
      active = false;
      clearTimeout(timer.current);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", online);
      runRef.current = () => undefined;
    };
  }, [userId, saving]);

  // Any change to the local list (an edit, a new or deleted trip) is sent soon.
  useEffect(() => {
    runRef.current();
  }, [trips]);

  return status;
}

/** Short status line for the menu. */
export function syncStatusText(status: SyncStatus): string | undefined {
  switch (status.kind) {
    case "ok":
      return `Поездки синхронизируются между вашими устройствами (обновлено в ${new Date(
        status.at,
      ).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}).`;
    case "syncing":
      return "Синхронизируем поездки…";
    case "offline":
      return "Нет связи: изменения отправятся на другие устройства позже.";
    case "not-ready":
      return "Синхронизация между устройствами пока не настроена: поездки есть только на этом устройстве.";
    case "error":
      return `Синхронизация: ${status.message}`;
    default:
      return undefined;
  }
}
