"use client";
import { useEffect, useState } from "react";
import { Link2, RefreshCw } from "lucide-react";
import type { Trip } from "@/lib/model";
import { browserOnline } from "@/lib/app-access";
import {
  canManageRoom,
  createRoom,
  rotateRoomInvite,
  type TripRoom,
} from "@/lib/room-client";
import { findTripRoom, rememberInvite, workingInvite } from "@/lib/room-invite";
import {
  PlanChangedError,
  replaceShared,
  shareLatest,
} from "@/lib/plan-updates";
import {
  planPublished,
  rememberPublished,
  sharedPlan,
} from "@/lib/shared-plan";
import type { AccountStorage } from "@/lib/storage";
import { Dialog } from "./dialog";
import { InviteLink } from "./invite-link";
import { RoomConfirmation } from "./room-confirmation";
import "./invites.css";

export interface Invitation {
  /** Null while the trip has not been shared yet. */
  room: TripRoom | null;
  /** The working code, if this device knows it. */
  code: string | null;
  /** The published plan differs and did not come from this device's trip. */
  newerElsewhere?: boolean;
}

/** Which of this device's trips holds which room's plan. */
export type RoomLinks = Pick<AccountStorage, "getTripRooms" | "setRoomCopy">;

const failureText = (failure: unknown) =>
  !browserOnline()
    ? "Нет интернета. Приглашение можно создать, когда появится связь."
    : failure instanceof Error
      ? failure.message
      : "Не удалось подготовить приглашение. Попробуйте ещё раз.";

async function loadInvitation(
  userId: string,
  trip: Trip,
  links: RoomLinks,
): Promise<Invitation> {
  const room = await findTripRoom(
    userId,
    trip.id,
    await links.getTripRooms(trip.id),
  );
  if (!room) return { room: null, code: null };
  const own = room.owner_id === userId;
  // The link survives deleting the trip and restoring it under a new id.
  if (own) await links.setRoomCopy(room.id, trip.id);
  const code = canManageRoom(room, userId)
    ? await workingInvite(userId, room.id)
    : null;
  if (!own) return { room, code };
  try {
    const latest = await shareLatest(userId, trip, room);
    return {
      room: latest.room,
      code,
      newerElsewhere: latest.state === "elsewhere",
    };
  } catch {
    // The link still works: the dialog shows that friends see an older plan.
    return { room, code };
  }
}

/** What the invitation dialog shows once the trip's room is known. */
export function InvitationBody({
  trip,
  userId,
  invitation,
  busy,
  onCreate,
  onReplace,
  onPublish,
}: {
  trip: Trip;
  userId: string;
  invitation: Invitation;
  busy: boolean;
  onCreate: () => void;
  onReplace: () => void;
  onPublish: () => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const [overwriting, setOverwriting] = useState(false);
  const { room, code, newerElsewhere } = invitation;
  if (!room)
    return (
      <>
        <p>
          Создайте ссылку и отправьте её друзьям. По ней они войдут в приложение
          и увидят план «{trip.title}»: события, цены, имена участников и
          заметки.
        </p>
        <p className="muted">
          Изменения плана будут приходить друзьям сами. Файлы билетов и броней
          останутся только у вас, уже записанные расходы — тоже, пока вы не
          сделаете их общими.
        </p>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={onCreate}
        >
          <Link2 size={17} aria-hidden="true" />
          Создать ссылку
        </button>
      </>
    );
  if (!canManageRoom(room, userId))
    return (
      <p>
        В эту поездку приглашает организатор. Попросите у него ссылку для
        друзей.
      </p>
    );

  const stale = room.owner_id === userId && !planPublished(trip, room);
  const joined = room.members.filter((member) => member.user_id !== userId);
  return (
    <>
      {stale ? (
        <div className="invite-notice" role="status">
          <p>
            {newerElsewhere
              ? "Общий план отличается от поездки на этом устройстве. Возможно, вы обновили его с другого устройства — тогда дождитесь синхронизации."
              : "Друзья пока видят прежний план: последние изменения ещё не отправлены."}
          </p>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() =>
              newerElsewhere ? setOverwriting(true) : onPublish()
            }
          >
            <RefreshCw size={16} aria-hidden="true" />
            Обновить план для друзей
          </button>
        </div>
      ) : null}
      {stale && overwriting ? (
        <RoomConfirmation
          title="Заменить общий план?"
          description="Друзья увидят поездку с этого устройства вместо того плана, который опубликован сейчас."
          confirmLabel="Да, заменить"
          busy={busy}
          onCancel={() => setOverwriting(false)}
          onConfirm={() => {
            setOverwriting(false);
            onPublish();
          }}
        />
      ) : null}
      {code ? (
        <>
          <p>
            Одна ссылка для всех друзей. Присоединиться сможет любой, у кого она
            есть, поэтому не публикуйте её открыто.
          </p>
          <InviteLink code={code} title={room.trip.title} />
        </>
      ) : (
        <>
          <p>
            Поездка уже общая, но на этом устройстве нет действующей ссылки.
            Создайте новую: прежняя перестанет работать, а те, кто уже
            присоединился, останутся.
          </p>
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={onReplace}
          >
            <Link2 size={17} aria-hidden="true" />
            Создать новую ссылку
          </button>
        </>
      )}
      <div>
        <h3>Присоединились · {joined.length}</h3>
        {joined.length ? (
          <ul className="invite-people">
            {joined.map((member) => (
              <li key={member.user_id}>
                {member.display_name ??
                  room.trip.members.find(
                    (person) =>
                      person.id ===
                      room.links.find((link) => link.user_id === member.user_id)
                        ?.person_id,
                  )?.name ??
                  "Без имени"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Пока никто.</p>
        )}
      </div>
      {code && !replacing ? (
        <div>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => setReplacing(true)}
          >
            Заменить ссылку
          </button>
        </div>
      ) : null}
      {code && replacing ? (
        <RoomConfirmation
          title="Заменить ссылку?"
          description="Прежняя ссылка перестанет работать. Те, кто уже присоединился, останутся в поездке."
          confirmLabel="Да, заменить"
          busy={busy}
          onCancel={() => setReplacing(false)}
          onConfirm={() => {
            setReplacing(false);
            onReplace();
          }}
        />
      ) : null}
    </>
  );
}

/** "Invite friends": one link for the whole trip, created on first use. */
export function InviteDialog({
  userId,
  trip,
  links,
  onRooms,
  onClose,
}: {
  userId: string;
  trip: Trip;
  links: RoomLinks;
  onRooms: () => void;
  onClose: () => void;
}) {
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const tripId = trip.id;

  useEffect(() => {
    let active = true;
    setInvitation(null);
    loadInvitation(userId, trip, links).then(
      (value) => {
        if (active) setInvitation(value);
      },
      (failure: unknown) => {
        if (active) setError(failureText(failure));
      },
    );
    return () => {
      active = false;
    };
    // The trip cannot be edited while this dialog is open: its id is enough.
  }, [userId, tripId, retry]);

  async function run(task: () => Promise<Invitation>, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setInvitation(await task());
      setNotice(done);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }
  const create = () =>
    run(async () => {
      // Another device may have shared the trip meanwhile: do not split it.
      const existing = await loadInvitation(userId, trip, links);
      if (existing.room) return existing;
      const { room, invite_code } = await createRoom(userId, sharedPlan(trip));
      rememberInvite(userId, room.id, invite_code);
      await links.setRoomCopy(room.id, trip.id);
      await rememberPublished(userId, room);
      return { room, code: invite_code };
    }, "");
  const replace = (room: TripRoom) =>
    run(async () => {
      const { invite_code } = await rotateRoomInvite(userId, room.id);
      rememberInvite(userId, room.id, invite_code);
      return { ...invitation, room, code: invite_code };
    }, "Новая ссылка готова. Прежняя больше не работает.");
  const publish = (room: TripRoom, code: string | null) =>
    run(async () => {
      try {
        return { room: await replaceShared(userId, trip, room), code };
      } catch (failure) {
        if (failure instanceof PlanChangedError)
          setInvitation({ room: failure.room, code, newerElsewhere: true });
        throw failure;
      }
    }, "План обновлён. Дальше изменения снова будут приходить друзьям сами.");

  return (
    <Dialog title="Пригласить друзей" onClose={onClose}>
      <div className="invite-body">
        {invitation ? (
          <InvitationBody
            trip={trip}
            userId={userId}
            invitation={invitation}
            busy={busy}
            onCreate={() => void create()}
            onReplace={() => invitation.room && void replace(invitation.room)}
            onPublish={() =>
              invitation.room && void publish(invitation.room, invitation.code)
            }
          />
        ) : error ? (
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setError("");
              setRetry((value) => value + 1);
            }}
          >
            Повторить
          </button>
        ) : (
          <p role="status">Проверяем приглашение…</p>
        )}
        {busy ? <p role="status">Подождите…</p> : null}
        {notice ? <p role="status">{notice}</p> : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="invite-more">
          <button type="button" className="text-button" onClick={onRooms}>
            Участники, роли и файлы
          </button>
        </div>
      </div>
    </Dialog>
  );
}
