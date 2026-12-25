"use client";
import { useEffect, useRef, useState } from "react";
import {
  EMPTY_BOOK,
  keptRows,
  type ExpenseBook,
  type ExpenseRow,
} from "@/lib/expense-book";
import { onDialogsClosed } from "@/lib/open-dialogs";
import { RoomClientError } from "@/lib/room-client";
import { syncExpenses } from "@/lib/room-expenses";
import type { AccountStorage } from "@/lib/storage";

/** While the expenses are on screen. */
const ACTIVE_POLL_MS = 15_000;
/** Otherwise only entries that still have to be sent. */
const IDLE_POLL_MS = 60_000;

export type SharedStatus =
  /** The trip has no room: expenses are the person's own. */
  | "none"
  /** Shown from this device while the server is being asked. */
  | "checking"
  | "ready"
  /** The server cannot be reached: shown from this device. */
  | "offline"
  /** The database has no shared expenses yet. */
  | "not-ready";

interface RoomBook {
  roomId: string;
  book: ExpenseBook;
}
interface State {
  tripId: string;
  live?: RoomBook;
  status: SharedStatus;
  /** Rooms that were deleted or left, while their expenses are still here. */
  closed: RoomBook[];
}
type ExpenseStorage = Pick<
  AccountStorage,
  | "getTripRooms"
  | "getExpenseBook"
  | "getUnsentExpenseRooms"
  | "updateExpenseBook"
>;

const failureStatus = (error: unknown): SharedStatus =>
  error instanceof RoomClientError && error.code === "ROOM_EXPENSES_NOT_READY"
    ? "not-ready"
    : "offline";

/** The same room on every device: with more people, then by id. */
const busiest = (rooms: RoomBook[]): RoomBook | undefined =>
  [...rooms].sort(
    (a, b) =>
      b.book.members - a.book.members || a.roomId.localeCompare(b.roomId),
  )[0];

/** One exchange with a room at a time, also across tabs of this browser. */
async function inTurn(
  roomId: string,
  task: () => Promise<ExpenseBook>,
): Promise<ExpenseBook> {
  return typeof navigator.locks?.request === "function"
    ? await navigator.locks.request(`vmeste-expenses-${roomId}`, task)
    : task();
}

/** The trip's shared expenses: exchange with its room and changes made here. */
export function useSharedExpenses({
  userId,
  tripId,
  storage,
  active,
}: {
  /** Whose storage is open; the session may be missing offline. */
  userId: string;
  tripId: string | undefined;
  storage: ExpenseStorage;
  active: boolean;
}) {
  const [state, setState] = useState<State>();
  const runRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!tripId) return;
    let alive = true;
    let running = false;
    let again = false;
    let waiting = false;
    let shown = false;
    /** Asked about once after opening the trip; people rarely come back. */
    const gone = new Set<string>();

    const read = async (): Promise<RoomBook[]> =>
      Promise.all(
        (await storage.getTripRooms(tripId)).map(async (roomId) => ({
          roomId,
          book: await storage.getExpenseBook(roomId),
        })),
      );
    function show(rooms: RoomBook[], status: SharedStatus) {
      const live = busiest(rooms.filter(({ book }) => !book.gone));
      if (!alive) return;
      setState({
        tripId: tripId!,
        live,
        status: live ? status : "none",
        closed: rooms.filter(({ book }) => book.gone && keptRows(book).length),
      });
    }
    const exchange = (roomId: string) =>
      inTurn(roomId, () =>
        syncExpenses(userId, roomId, (change) =>
          storage.updateExpenseBook(roomId, change),
        ),
      );
    /** Entries of trips that are not open must reach the friends too. */
    async function sendOthers(open: Set<string>) {
      if (navigator.onLine)
        for (const roomId of await storage.getUnsentExpenseRooms())
          if (!open.has(roomId))
            await exchange(roomId).catch(() => {
              /* Stays queued for the next round. */
            });
      waiting = (await storage.getUnsentExpenseRooms()).length > 0;
    }
    async function look() {
      const known = await read();
      // A slow server must not hide what is already on this device.
      if (!shown) show(known, "checking");
      shown = true;
      let status: SharedStatus = "ready";
      if (!navigator.onLine) status = "offline";
      else
        for (const { roomId } of known) {
          if (gone.has(roomId)) continue;
          try {
            const book = await exchange(roomId);
            if (book.gone) gone.add(roomId);
          } catch (error) {
            status = failureStatus(error);
          }
        }
      show(await read(), status);
      await sendOthers(new Set(known.map(({ roomId }) => roomId)));
    }
    async function run() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        await look();
      } catch {
        /* This device's storage failed: the next round tries again. */
      } finally {
        running = false;
        if (again && alive) {
          again = false;
          void run();
        }
      }
    }
    runRef.current = () => void run();
    void run();
    const poll = setInterval(
      () => {
        if (document.visibilityState === "visible" && (active || waiting))
          void run();
      },
      active ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    );
    const wake = () => {
      if (document.visibilityState === "visible") void run();
    };
    // The room may have just been created in the invitation dialog.
    const unsubscribe = onDialogsClosed(() => void run());
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      alive = false;
      clearInterval(poll);
      unsubscribe();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      runRef.current = () => undefined;
    };
  }, [userId, tripId, storage, active]);

  const current = state && state.tripId === tripId ? state : undefined;
  const live = current?.live;
  const closed: ExpenseRow[] =
    current?.closed.flatMap(({ book }) => keptRows(book)) ?? [];
  return {
    status: current?.status ?? "none",
    /** False until the first look at this device's storage. */
    known: Boolean(current),
    book: live?.book ?? EMPTY_BOOK,
    /** Expenses left from rooms that are closed for this account. */
    closed,
    /** Stored on this device at once and sent as soon as possible. */
    async change(
      update: (book: ExpenseBook) => ExpenseBook,
    ): Promise<ExpenseBook> {
      if (!live) throw new Error("У этой поездки нет общих расходов.");
      const book = await storage.updateExpenseBook(live.roomId, update);
      setState((shown) =>
        shown?.live?.roomId === live.roomId
          ? { ...shown, live: { ...shown.live, book } }
          : shown,
      );
      runRef.current();
      return book;
    },
    /** The closed rooms' expenses are in the trip now. */
    async forgetClosed(): Promise<void> {
      for (const { roomId } of current?.closed ?? [])
        await storage.updateExpenseBook(roomId, () => ({
          ...EMPTY_BOOK,
          gone: true,
        }));
      setState((shown) => shown && { ...shown, closed: [] });
    },
  };
}
export type SharedExpenses = ReturnType<typeof useSharedExpenses>;
