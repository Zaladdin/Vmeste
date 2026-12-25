"use client";
import { useEffect, useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { formatDate } from "@/lib/model";
import { countOf } from "@/lib/plural";
import {
  joinRoom,
  RoomClientError,
  setRoomDisplayName,
  type TripRoom,
} from "@/lib/room-client";
import { inviteCodeFrom } from "@/lib/room-invite";
import { ORGANIZER_NAME } from "@/lib/shared-plan";
import { Dialog } from "./dialog";
import { SelfClaim } from "./room-claims";
import "./invites.css";

const failureText = (failure: unknown) =>
  failure instanceof RoomClientError && failure.code === "ROOM_INVALID_CODE"
    ? "Эта ссылка больше не действует. Попросите организатора прислать новую."
    : failure instanceof Error
      ? failure.message
      : "Не удалось присоединиться. Попробуйте ещё раз.";

/** The room just joined: who am I in it, and on to the plan. */
export function JoinedRoom({
  room,
  userId,
  busy,
  onAction,
  onOpen,
}: {
  room: TripRoom;
  userId: string;
  busy: boolean;
  onAction: (task: () => Promise<TripRoom>, notice: string) => void;
  onOpen: () => void;
}) {
  const own = room.owner_id === userId;
  const summary = useRef<HTMLParagraphElement>(null);
  // The form with the focused button is gone: start reading from the trip.
  useEffect(() => summary.current?.focus(), []);
  /** A plan that names only the organizer has nobody to recognise oneself in. */
  const namesFriends = room.trip.members.some(
    (member) => member.name !== ORGANIZER_NAME,
  );
  return (
    <>
      <p className="invite-trip" ref={summary} tabIndex={-1}>
        <strong>{room.trip.title}</strong>
        {room.trip.destination} · {formatDate(room.trip.startDate)} —{" "}
        {formatDate(room.trip.endDate)} ·{" "}
        {countOf(room.trip.events.length, {
          one: "событие",
          few: "события",
          many: "событий",
        })}
      </p>
      {own ? (
        <p>Это ваша поездка: вы её организатор. Ссылка нужна вашим друзьям.</p>
      ) : namesFriends ? (
        <SelfClaim
          room={room}
          userId={userId}
          busy={busy}
          onAction={onAction}
        />
      ) : null}
      <button
        type="button"
        className="button primary"
        disabled={busy}
        onClick={onOpen}
      >
        Открыть план
      </button>
      {!own ? (
        <p className="muted">
          План сохранится в ваши поездки и будет доступен без интернета.
          Изменения организатора будут появляться в нём сами, а ваши правки
          увидите только вы.
        </p>
      ) : null}
    </>
  );
}

/** Answer an invite link, or paste one by hand. */
export function JoinDialog({
  userId,
  code,
  broken = false,
  suggestedName = "",
  onJoined,
  onOpenPlan,
  onDecline,
  onClose,
}: {
  userId: string;
  /** From the opened link; null asks to paste one. */
  code: string | null;
  /** The opened link was cut off. */
  broken?: boolean;
  suggestedName?: string;
  /** The server accepted this code: it needs no other answer. */
  onJoined: (code: string) => void;
  /** Save the shared plan to this account's trips and show it. */
  onOpenPlan: (room: TripRoom) => Promise<void>;
  /** The invite is answered or useless: do not ask again. */
  onDecline: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(suggestedName);
  const [pasted, setPasted] = useState("");
  const [room, setRoom] = useState<TripRoom | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [useless, setUseless] = useState(false);
  /** Saving already failed once: let the person out of the dialog. */
  const [saveFailed, setSaveFailed] = useState(false);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (failure) {
      setUseless(
        failure instanceof RoomClientError &&
          failure.code === "ROOM_INVALID_CODE",
      );
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }
  const join = () =>
    run(async () => {
      const invite = code ?? inviteCodeFrom(pasted);
      if (!invite)
        throw new Error(
          "В тексте нет полной ссылки. Скопируйте её целиком из сообщения.",
        );
      const joined = await joinRoom(userId, invite);
      onJoined(invite);
      if (joined.owner_id === userId) {
        setRoom(joined);
        return;
      }
      try {
        setRoom(await setRoomDisplayName(userId, joined.id, name));
      } catch {
        // Already in the trip: a missing name must not look like a failure.
        setRoom(joined);
        setNotice(
          "Вы в поездке, но имя не сохранилось. Его можно указать позже в комнате.",
        );
      }
    });

  const openPlan = (joined: TripRoom) =>
    run(async () => {
      try {
        await onOpenPlan(joined);
      } catch (failure) {
        setSaveFailed(true);
        throw failure;
      }
    });
  function close() {
    if (busy) return;
    if (!room) (useless ? onDecline : onClose)();
    // Closing must not leave a friend without the plan they joined for.
    else if (room.owner_id === userId || saveFailed) onClose();
    else void openPlan(room);
  }

  return (
    <Dialog
      title={room ? "Вы в поездке" : "Приглашение в поездку"}
      onClose={close}
    >
      <div className="invite-body">
        {room ? (
          <JoinedRoom
            room={room}
            userId={userId}
            busy={busy}
            onAction={(task, message) =>
              void run(async () => {
                setRoom(await task());
                setNotice(message);
              })
            }
            onOpen={() => void openPlan(room)}
          />
        ) : (
          <form
            className="invite-body"
            onSubmit={(event) => {
              event.preventDefault();
              void join();
            }}
          >
            <p>
              {broken
                ? "Ссылка пришла не полностью. Вставьте её ещё раз целиком или попросите новую."
                : code
                  ? "Вас пригласили в общую поездку. Укажите имя, чтобы друзья вас узнали."
                  : "Вставьте ссылку-приглашение, которую прислал организатор."}
            </p>
            {code ? null : (
              <label className="field">
                <span>Ссылка или код</span>
                <input
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                  maxLength={1000}
                  required
                  autoComplete="off"
                  disabled={busy}
                />
              </label>
            )}
            <label className="field">
              <span>Ваше имя</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                pattern=".*\S.*"
                title="Напишите имя"
                required
                placeholder="Например, Анна"
                autoComplete="name"
                disabled={busy}
              />
            </label>
            <div className="invite-buttons">
              <button className="button primary" disabled={busy}>
                <LogIn size={17} aria-hidden="true" />
                {busy ? "Присоединяемся…" : "Присоединиться"}
              </button>
              {code ? (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={onDecline}
                >
                  Отказаться
                </button>
              ) : null}
            </div>
          </form>
        )}
        {notice ? <p role="status">{notice}</p> : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
