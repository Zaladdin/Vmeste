"use client";
import { useEffect, useRef, useState } from "react";
import type { Trip } from "@/lib/model";
import { planChanges } from "@/lib/plan-changes";
import {
  updateSharedPlans,
  type PlanProblem,
  type PlanUpdateDeps,
  type PlanUpdateResult,
  type RoomMemos,
} from "@/lib/plan-updates";
import { RoomClientError, type TripRoom } from "@/lib/room-client";
import { dialogOpen, onDialogsClosed } from "@/lib/open-dialogs";
import type { SyncStatus } from "./use-trip-sync";

/** After a sync round: the trips are as fresh as they get. */
const AFTER_SYNC_MS = 300;
/** After an edit when sync has not answered by then. */
const DEBOUNCE_MS = 5000;
/** Look for the organizer's changes this often while the app is visible. */
const POLL_MS = 60_000;

/** A sync round this recent has brought everything from other devices. */
const SYNC_FRESH_MS = 90_000;
/** A failing sync must not hold the organizer's changes back forever. */
const SYNC_WAIT_MS = 120_000;

type PlanStorage = PlanUpdateDeps["storage"];

/** What the organizer changed in the open trip since the friend last looked. */
function useUnseenChanges(
  trip: Trip | undefined,
  storage: PlanStorage,
  version: number,
) {
  const [unseen, setUnseen] = useState<{
    trip: Trip;
    roomId: string;
    /** The plan the shown changes lead to. */
    plan: Trip;
    changes: string[];
  }>();
  useEffect(() => {
    let active = true;
    const followed = trip?.followed;
    if (trip && followed)
      storage.getSeenPlan(followed.roomId).then(
        (seen) => {
          if (!active) return;
          const { roomId, plan } = followed;
          const changes = seen ? planChanges(seen, plan, trip) : [];
          setUnseen({ trip, roomId, plan, changes });
        },
        () => {
          /* The plan itself is already up to date: only the list is missing. */
        },
      );
    return () => {
      active = false;
    };
  }, [trip, version, storage]);
  return unseen && unseen.trip.id === trip?.id ? unseen : undefined;
}

/**
 * Whether sync has just run, so this device holds the newest copy. Updating an
 * older one would look like the friend edited the trip on two devices.
 */
function syncSettled(status: SyncStatus, waitingSince?: number): boolean {
  if (status.kind === "not-ready") return true;
  if (status.kind === "ok" && Date.now() - status.at < SYNC_FRESH_MS)
    return true;
  return waitingSince !== undefined && Date.now() - waitingSince > SYNC_WAIT_MS;
}

/**
 * Sends the organizer's edits to friends and brings them into friends' copies:
 * after each sync round or edit, when the app comes back, and every minute.
 */
export function useSharedPlans({
  userId,
  trips,
  trip,
  storage,
  syncStatus,
  canApply,
  apply,
  onUpdated,
}: {
  userId: string | undefined;
  trips: Trip[];
  /** The open trip. */
  trip: Trip | undefined;
  storage: PlanStorage;
  syncStatus: SyncStatus;
  /** False while something is being saved. */
  canApply: PlanUpdateDeps["canApply"];
  apply: PlanUpdateDeps["apply"];
  /** Copies that have just received the organizer's changes. */
  onUpdated: (trips: Trip[]) => void;
}) {
  const [problems, setProblems] = useState<Record<string, PlanProblem>>({});
  const [version, setVersion] = useState(0);
  const latest = useRef({ storage, canApply, apply, onUpdated, syncStatus });
  useEffect(() => {
    latest.current = { storage, canApply, apply, onUpdated, syncStatus };
  });
  const memos = useRef<RoomMemos>(new Map());
  const scheduleRef = useRef<(delay: number) => void>(() => undefined);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    let running = false;
    let disabled = false;
    let lastRun = 0;
    /** An update is ready but the copy may not be changed yet. */
    let waiting = false;
    /** Counted only while the app is awake and online. */
    let waitingSince: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    memos.current = new Map();
    setProblems({});

    const round = () =>
      updateSharedPlans({
        userId,
        storage: latest.current.storage,
        memos: memos.current,
        canApply: () =>
          active &&
          !dialogOpen() &&
          latest.current.canApply() &&
          syncSettled(latest.current.syncStatus, waitingSince),
        apply: (next, expected) => latest.current.apply(next, expected),
      });
    async function run() {
      if (!active || disabled || !navigator.onLine) return;
      if (running) {
        schedule(DEBOUNCE_MS);
        return;
      }
      running = true;
      // The device slept: sync has not had its chance yet.
      if (Date.now() - lastRun > 2 * POLL_MS) waitingSince = undefined;
      lastRun = Date.now();
      try {
        // One round per account across all open tabs of this browser.
        const result: PlanUpdateResult | null =
          typeof navigator.locks?.request === "function"
            ? await navigator.locks.request(
                `vmeste-rooms-${userId}`,
                { ifAvailable: true },
                (lock) => (lock ? round() : null),
              )
            : await round();
        if (!active || !result) return;
        setProblems(result.problems);
        setVersion((value) => value + 1);
        if (result.updated.length) latest.current.onUpdated(result.updated);
        waiting = result.waiting;
        waitingSince = waiting ? (waitingSince ?? Date.now()) : undefined;
      } catch (error) {
        // Without the rooms migration there is nothing to look at; any other
        // failure (no connection) is tried again by the next round.
        if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
          disabled = true;
      } finally {
        running = false;
      }
    }
    function schedule(delay: number) {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), delay);
    }
    scheduleRef.current = schedule;
    schedule(DEBOUNCE_MS);

    const poll = setInterval(() => {
      const recent = Date.now() - lastRun < POLL_MS / 2;
      if (document.visibilityState === "visible" && !recent) void run();
    }, POLL_MS);
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      waitingSince = undefined;
      schedule(DEBOUNCE_MS);
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    const unsubscribe = onDialogsClosed(() => {
      if (waiting) schedule(AFTER_SYNC_MS);
    });
    return () => {
      active = false;
      unsubscribe();
      clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      scheduleRef.current = () => undefined;
    };
  }, [userId]);

  useEffect(() => scheduleRef.current(DEBOUNCE_MS), [trips]);
  const syncedAt = syncStatus.kind === "ok" ? syncStatus.at : 0;
  useEffect(() => {
    if (syncedAt) scheduleRef.current(AFTER_SYNC_MS);
  }, [syncedAt]);

  const unseen = useUnseenChanges(trip, storage, version);

  /** The person has just decided about this room: hide the question at once. */
  function settle(room: TripRoom) {
    memos.current.delete(room.id);
    setProblems((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([, item]) => item.room.id !== room.id),
      ),
    );
    setVersion((value) => value + 1);
    scheduleRef.current(AFTER_SYNC_MS);
  }
  return {
    changes: unseen?.changes ?? [],
    problem: trip ? problems[trip.id] : undefined,
    settle,
    /** The question may be settled elsewhere: it stays until that is known. */
    recheck(shown: PlanProblem) {
      memos.current.set(shown.room.id, { room: shown.room, problem: shown });
      scheduleRef.current(AFTER_SYNC_MS);
    },
    /** The friend has read the list of changes on the screen. */
    async markSeen() {
      if (!unseen) return;
      await storage.setSeenPlan(unseen.roomId, unseen.plan);
      setVersion((value) => value + 1);
    },
  };
}
