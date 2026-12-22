"use client";

import { useEffect, useRef, useState } from "react";
import {
  Users,
  Plus,
  RefreshCw,
  LogIn,
  ShieldCheck,
  Download,
  WifiOff,
} from "lucide-react";
import type { Trip } from "@/lib/model";
import { formatDate, eventKinds, instantOf } from "@/lib/model";
import {
  roomCapabilities,
  listRooms,
  readRoom,
  createRoom,
  joinRoom,
  linkRoomPerson,
  rotateRoomInvite,
  leaveRoom,
  removeRoomMember,
  deleteRoom,
  setRoomDisplayName,
  roomAccessLost,
  type RoomSummary,
  type TripRoom,
  canManageRoom,
  removeAllRoomFiles,
  roomRole,
} from "@/lib/room-client";
import { Dialog } from "./dialog";
import { CopyValue } from "./copy-value";
import { InviteLink } from "./invite-link";
import {
  findTripRoom,
  forgetInvite,
  inviteCodeFrom,
  rememberInvite,
} from "@/lib/room-invite";
import { replaceShared } from "@/lib/plan-updates";
import {
  planPublished,
  publishedFromHere,
  rememberPublished,
  sharedPlan,
} from "@/lib/shared-plan";
import type { RoomLinks } from "./invite-dialog";
import { ClaimRequests, SelfClaim } from "./room-claims";
import {
  MemberRole,
  RoomFiles,
  RoomLog,
  canRemoveMember,
  roleDescriptions,
} from "./room-admin";
import { RoomConfirmation } from "./room-confirmation";
import "./rooms.css";
import { zoneCity } from "@/lib/time-zones";

const SEEN_KEY = "vmeste-room-seen";
/** Room revisions this browser has already shown, to badge updated rooms. */
function readSeen(userId: string): Record<string, number> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(`${SEEN_KEY}:${userId}`) ?? "{}",
    );
    return typeof value === "object" && value !== null
      ? (value as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}
function markSeen(userId: string, roomId: string, revision: number) {
  try {
    localStorage.setItem(
      `${SEEN_KEY}:${userId}`,
      JSON.stringify({ ...readSeen(userId), [roomId]: revision }),
    );
  } catch {
    /* Badges are a convenience only. */
  }
}
const failureText = (failure: unknown) =>
  failure instanceof Error
    ? failure.message
    : "Не удалось выполнить действие. Попробуйте ещё раз.";

export function RoomsHub({
  userId,
  trip,
  open,
  onToggle,
  onSaveCopy,
  links: tripLinks,
}: {
  userId: string;
  trip?: Trip;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** Save the shared plan as (or into) this account's own trip. */
  onSaveCopy?: (room: TripRoom) => Promise<string>;
  links: RoomLinks;
}) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [room, setRoom] = useState<TripRoom | null>(null);
  const [invite, setInvite] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [roomWarning, setRoomWarning] = useState("");
  const [joinName, setJoinName] = useState("");
  const [myName, setMyName] = useState<string | null>(null);
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [confirmation, setConfirmation] = useState<
    | { kind: "delete"; roomId: string }
    | { kind: "overwrite"; roomId: string }
    | { kind: "remove"; roomId: string; userId: string }
    | null
  >(null);
  const confirmationTrigger = useRef<HTMLButtonElement | null>(null);
  const alive = useRef(false);
  const operation = useRef(0);
  const roomId = room?.id;
  const tripId = trip?.id;
  /** Rooms linked with the open trip, also after it came back from trash. */
  const [tripRooms, setTripRooms] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setTripRooms([]);
    if (tripId)
      tripLinks.getTripRooms(tripId).then(
        (ids) => {
          if (active) setTripRooms(ids);
        },
        () => {
          /* Then only the trip's own id is compared. */
        },
      );
    return () => {
      active = false;
    };
  }, [tripId, roomId, tripLinks]);

  useEffect(() => {
    alive.current = true;
    let active = true;
    setAvailable(null);
    setRooms([]);
    setSeen(readSeen(userId));
    (async () => {
      try {
        const ready = await roomCapabilities(userId);
        if (!active) return;
        setAvailable(ready);
        if (ready) {
          const items = await listRooms(userId);
          if (active) {
            setRooms(items);
            setError("");
          }
        }
      } catch {
        if (active) {
          setAvailable(false);
          setError(
            "Комнаты пока недоступны. Проверьте подключение и настройку облака.",
          );
        }
      }
    })();
    return () => {
      active = false;
      alive.current = false;
      operation.current++;
    };
  }, [userId, retry]);

  useEffect(() => {
    if (!roomId) return;
    let active = true,
      pending = false;
    async function refresh() {
      if (pending || busy) return;
      pending = true;
      try {
        const latest = await readRoom(userId, roomId!);
        if (active) {
          setRoomWarning("");
          setRoom((current) => (current?.id === latest.id ? latest : current));
        }
      } catch (failure) {
        if (!active) return;
        if (roomAccessLost(failure)) {
          setRoom(null);
          setInvite("");
          setLinks({});
          setRooms([]);
          setError(failureText(failure));
        } else {
          // A brief network drop must not close the room or lose the invite.
          setRoomWarning(
            "Нет связи с комнатой — показана последняя загруженная версия.",
          );
        }
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(() => void refresh(), 15000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", focus);
    };
  }, [userId, roomId, busy]);

  async function refreshList() {
    const items = await listRooms(userId);
    if (alive.current) setRooms(items);
  }
  async function run<T>(task: () => Promise<T>, apply: (value: T) => void) {
    if (busy) return;
    const version = ++operation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await task();
      if (!alive.current || version !== operation.current) return;
      apply(value);
      try {
        await refreshList();
      } catch {
        if (alive.current) setRooms([]);
      }
    } catch (failure) {
      if (alive.current && version === operation.current) {
        if (roomAccessLost(failure)) {
          setRoom(null);
          setInvite("");
          setLinks({});
          setRooms([]);
          setError(failureText(failure));
        } else if (room) {
          // Keep the open room, chosen links and invite; explain inside it.
          setRoomWarning(failureText(failure));
        } else setError(failureText(failure));
      }
    } finally {
      if (alive.current && version === operation.current) setBusy(false);
    }
  }
  function showRoom(value: TripRoom) {
    setConfirmation(null);
    setRoomWarning("");
    // The invite stays visible while the same room is refreshed or edited.
    if (room?.id !== value.id) {
      setInvite("");
      setMyName(null);
    }
    setRoom(value);
    setLinks({});
    markSeen(userId, value.id, value.revision);
    setSeen(readSeen(userId));
  }
  function closeRoom() {
    setConfirmation(null);
    setRoomWarning("");
    setMyName(null);
    operation.current++;
    setRoom(null);
    setLinks({});
    setInvite("");
    setBusy(false);
  }
  const owner = room?.owner_id === userId;
  const manager = room ? canManageRoom(room, userId) : false;
  const me = room?.members.find((member) => member.user_id === userId);
  const nameDraft = myName ?? me?.display_name ?? "";
  const ownTrip =
    owner &&
    room &&
    trip &&
    (trip.id === room.trip.id || tripRooms.includes(room.id))
      ? trip
      : null;
  const unpublished = Boolean(ownTrip && room && !planPublished(ownTrip, room));
  async function openTripRoom(shared: Trip) {
    // One trip, one room: a second one would split the group.
    const existing = await findTripRoom(
      userId,
      shared.id,
      await tripLinks.getTripRooms(shared.id),
    );
    if (existing) return { room: existing, invite_code: null };
    const created = await createRoom(userId, sharedPlan(shared));
    rememberInvite(userId, created.room.id, created.invite_code);
    await tripLinks.setRoomCopy(created.room.id, shared.id);
    await rememberPublished(userId, created.room);
    return created;
  }
  function memberLabel(member: TripRoom["members"][number]) {
    const person = room?.trip.members.find(
      (item) =>
        item.id ===
        room?.links.find((link) => link.user_id === member.user_id)?.person_id,
    );
    return (
      member.display_name ??
      person?.name ??
      (member.user_id === room?.owner_id ? "Организатор" : "Участник")
    );
  }
  function roomAction(task: () => Promise<TripRoom>, message: string) {
    void run(task, (value) => {
      showRoom(value);
      setNotice(message);
    });
  }
  const publishOwn = (own: Trip, shown: TripRoom) =>
    void run(() => replaceShared(userId, own, shown), showRoom);
  /** The room may hold a newer plan from another device: ask before replacing. */
  async function askToPublish(own: Trip, shown: TripRoom) {
    if (await publishedFromHere(userId, shown)) publishOwn(own, shown);
    else setConfirmation({ kind: "overwrite", roomId: shown.id });
  }
  function cancelConfirmation() {
    setConfirmation(null);
    confirmationTrigger.current?.focus();
  }

  return (
    <details
      id="rooms-hub"
      className="rooms-hub"
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary
        onClick={(event) => {
          // Controlled open (inside the rooms dialog): collapsing would close it.
          if (open) event.preventDefault();
        }}
      >
        <Users size={19} />
        <span>Комнаты поездок</span>
        <small>{rooms.length || "Пригласить друзей"}</small>
      </summary>
      <div className="rooms-content">
        <p>
          Личные поездки доступны только вам. В комнате участники видят общий
          план: изменения организатора приходят им сами.
        </p>
        {available === null ? (
          <p role="status">Проверяем комнаты…</p>
        ) : !available ? (
          <div className="rooms-setup">
            <p>
              Комнаты ещё не подключены к базе. ID аккаунта уже доступен вверху
              страницы.
            </p>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => setRetry((value) => value + 1)}
            >
              Проверить подключение
            </button>
          </div>
        ) : (
          <>
            <form
              className="room-join"
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  async () => {
                    const joined = await joinRoom(
                      userId,
                      inviteCodeFrom(joinCode) ?? joinCode,
                    );
                    if (!joinName.trim()) return { room: joined, note: "" };
                    try {
                      return {
                        room: await setRoomDisplayName(
                          userId,
                          joined.id,
                          joinName,
                        ),
                        note: "",
                      };
                    } catch (failure) {
                      return { room: joined, note: failureText(failure) };
                    }
                  },
                  (value) => {
                    showRoom(value.room);
                    setJoinCode("");
                    setJoinName("");
                    if (value.note) setNotice(value.note);
                  },
                );
              }}
            >
              <label>
                Ссылка-приглашение или код
                <input
                  value={joinCode}
                  onChange={(event) => setJoinCode(event.target.value)}
                  maxLength={1000}
                  required
                  placeholder="Вставьте ссылку от организатора"
                  autoComplete="off"
                  disabled={busy}
                />
              </label>
              <label>
                Ваше имя для участников
                <input
                  value={joinName}
                  onChange={(event) => setJoinName(event.target.value)}
                  maxLength={60}
                  placeholder="Например, Анна"
                  autoComplete="name"
                  disabled={busy}
                />
              </label>
              <button
                className="button primary"
                disabled={busy || !joinCode.trim()}
              >
                <LogIn size={17} />
                Войти в комнату
              </button>
            </form>
            {trip ? (
              <div className="room-create">
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => openTripRoom(trip),
                      (value) => {
                        showRoom(value.room);
                        if (value.invite_code) setInvite(value.invite_code);
                        else setNotice("У этой поездки уже есть комната.");
                      },
                    )
                  }
                >
                  <Plus size={17} />
                  Создать комнату этой поездки
                </button>
                <small>
                  Будут опубликованы план «{trip.title}», имена участников и
                  заметки. Оригиналы билетов и брони не передаются.
                </small>
              </div>
            ) : (
              <p className="muted">
                Чтобы создать свою комнату, сначала добавьте поездку. В чужую
                комнату можно войти сразу по ссылке.
              </p>
            )}
            <div className="room-list">
              {rooms.map((item) => (
                <button
                  className="room-pick"
                  key={item.id}
                  disabled={busy}
                  onClick={() =>
                    void run(() => readRoom(userId, item.id), showRoom)
                  }
                >
                  <Users size={18} />
                  <span>
                    {item.title}
                    <small>
                      {item.owner_id === userId
                        ? "Вы — организатор"
                        : "Участник комнаты"}
                      {item.owner_id !== userId &&
                      seen[item.id] !== undefined &&
                      item.revision > seen[item.id]
                        ? " · план обновлён"
                        : ""}
                    </small>
                  </span>
                </button>
              ))}
              {!rooms.length ? (
                <p className="muted">У вас пока нет комнат.</p>
              ) : null}
            </div>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void run(() => listRooms(userId), setRooms)}
            >
              <RefreshCw size={15} />
              Обновить список
            </button>
          </>
        )}
        {busy ? <p role="status">Сохраняем и проверяем доступ…</p> : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
      </div>
      {room ? (
        <Dialog title={room.trip.title} onClose={closeRoom} wide>
          <div className="room-detail">
            {roomWarning ? (
              <p className="room-warning" role="alert">
                <WifiOff size={16} aria-hidden="true" />
                {roomWarning}
              </p>
            ) : null}
            {busy ? <p role="status">Сохраняем и проверяем доступ…</p> : null}
            {notice ? <p role="status">{notice}</p> : null}
            <p className="room-role">
              <ShieldCheck size={17} />
              {roleDescriptions[roomRole(room, userId) ?? "viewer"]}
            </p>
            <CopyValue label="ID комнаты" value={room.id} />
            <p className="muted">
              Для входа нужна ссылка-приглашение. Сам ID комнаты доступ не
              открывает.
            </p>
            <div className="room-actions">
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  void run(() => readRoom(userId, room.id), showRoom)
                }
              >
                <RefreshCw size={16} />
                Обновить комнату
              </button>
              {manager ? (
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      async () => {
                        const result = await rotateRoomInvite(userId, room.id);
                        return {
                          ...result,
                          room: await readRoom(userId, room.id),
                        };
                      },
                      (value) => {
                        showRoom(value.room);
                        setInvite(value.invite_code);
                        rememberInvite(
                          userId,
                          value.room.id,
                          value.invite_code,
                        );
                        setNotice(
                          "Новая ссылка готова. Прежняя больше не действует.",
                        );
                      },
                    )
                  }
                >
                  Новая ссылка-приглашение
                </button>
              ) : null}
              {owner ? (
                <>
                  {ownTrip ? (
                    <button
                      className={`button ${unpublished ? "primary" : "secondary"}`}
                      disabled={busy || !unpublished}
                      title={
                        unpublished
                          ? undefined
                          : "Общий план совпадает с вашей поездкой."
                      }
                      onClick={(event) => {
                        confirmationTrigger.current = event.currentTarget;
                        void askToPublish(ownTrip, room);
                      }}
                    >
                      {unpublished
                        ? "Опубликовать изменения поездки"
                        : "План опубликован"}
                    </button>
                  ) : null}
                </>
              ) : (
                <>
                  {onSaveCopy ? (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => onSaveCopy(room),
                          (message) => setNotice(message),
                        )
                      }
                    >
                      <Download size={16} />
                      Сохранить или обновить у себя
                    </button>
                  ) : null}
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => leaveRoom(userId, room.id),
                        () => {
                          closeRoom();
                          setNotice("Вы вышли из комнаты.");
                        },
                      )
                    }
                  >
                    Выйти из комнаты
                  </button>
                </>
              )}
            </div>
            {unpublished ? (
              <p className="room-warning" role="status">
                План у участников отличается от поездки на этом устройстве.
              </p>
            ) : null}
            {ownTrip &&
            unpublished &&
            confirmation?.kind === "overwrite" &&
            confirmation.roomId === room.id ? (
              <RoomConfirmation
                title="Заменить общий план?"
                description="Возможно, его обновили с другого вашего устройства. Участники увидят поездку с этого устройства вместо опубликованной."
                confirmLabel="Да, заменить"
                busy={busy}
                onCancel={cancelConfirmation}
                onConfirm={() => {
                  setConfirmation(null);
                  publishOwn(ownTrip, room);
                }}
              />
            ) : null}
            <form
              className="room-name"
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  () => setRoomDisplayName(userId, room.id, nameDraft),
                  (value) => {
                    showRoom(value);
                    setNotice("Имя сохранено. Его видят участники комнаты.");
                  },
                );
              }}
            >
              <label>
                Ваше имя в комнате
                <input
                  value={nameDraft}
                  maxLength={60}
                  disabled={busy}
                  placeholder="Как вас показывать участникам"
                  onChange={(event) => setMyName(event.target.value)}
                />
              </label>
              <button
                className="button secondary"
                disabled={busy || nameDraft.trim() === (me?.display_name ?? "")}
              >
                Сохранить имя
              </button>
            </form>
            {invite ? (
              <div className="room-invite">
                <InviteLink code={invite} title={room.trip.title} />
                <p>
                  Отправьте ссылку друзьям: после входа они сразу попадут в
                  общий план. Снова открыть её можно кнопкой «Пригласить
                  друзей».
                </p>
              </div>
            ) : null}
            <SelfClaim
              room={room}
              userId={userId}
              busy={busy}
              onAction={roomAction}
            />
            <ClaimRequests
              room={room}
              userId={userId}
              busy={busy}
              onAction={roomAction}
            />
            <h3>Люди из поездки</h3>
            <p>
              У каждого человека свой ID. Участник отмечает себя кнопкой «Это
              я», организатор или администратор подтверждает; они же могут сами
              связать человека с аккаунтом после входа этого аккаунта в комнату.
            </p>
            <div className="room-people">
              {room.trip.members.map((person) => {
                const binding =
                  room.links.find((link) => link.person_id === person.id)
                    ?.user_id ?? "";
                const choice = links[person.id] ?? binding;
                return (
                  <article key={person.id} className="room-person">
                    <h4>{person.name}</h4>
                    <CopyValue label="ID участника" value={person.id} />
                    {binding ? (
                      <CopyValue label="ID аккаунта" value={binding} />
                    ) : (
                      <p className="muted">Аккаунт пока не связан.</p>
                    )}
                    {manager ? (
                      <div className="room-link">
                        <label>
                          Аккаунт для {person.name}
                          <select
                            aria-label={`Аккаунт для ${person.name}`}
                            value={choice}
                            disabled={busy}
                            onChange={(event) =>
                              setLinks((current) => ({
                                ...current,
                                [person.id]: event.target.value,
                              }))
                            }
                          >
                            <option value="">Без привязки</option>
                            {room.members.map((member) => (
                              <option
                                key={member.user_id}
                                value={member.user_id}
                                disabled={room.links.some(
                                  (link) =>
                                    link.user_id === member.user_id &&
                                    link.person_id !== person.id,
                                )}
                              >
                                {member.user_id === userId
                                  ? "Мой аккаунт"
                                  : (member.display_name ??
                                    `Аккаунт ${member.user_id.slice(0, 8)}`)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          className="button secondary"
                          disabled={busy || choice === binding}
                          onClick={() =>
                            void run(
                              () =>
                                linkRoomPerson(
                                  userId,
                                  room.id,
                                  person.id,
                                  choice || null,
                                  room.revision,
                                ),
                              showRoom,
                            )
                          }
                        >
                          Сохранить привязку
                        </button>
                      </div>
                    ) : null}
                  </article>
                );
              })}
              {!room.trip.members.length ? (
                <p className="muted">В плане пока не указаны люди.</p>
              ) : null}
            </div>
            <h3>Аккаунты в комнате</h3>
            <div className="room-roster">
              {room.members.map((member) => (
                <div key={member.user_id}>
                  <strong>
                    {memberLabel(member)}
                    {member.user_id === userId ? " · Вы" : ""}
                  </strong>
                  <CopyValue label="ID аккаунта" value={member.user_id} />
                  <MemberRole
                    room={room}
                    userId={userId}
                    memberId={member.user_id}
                    busy={busy}
                    onAction={roomAction}
                  />
                  {canRemoveMember(room, userId, member.user_id) ? (
                    <>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={(event) => {
                          confirmationTrigger.current = event.currentTarget;
                          setConfirmation({
                            kind: "remove",
                            roomId: room.id,
                            userId: member.user_id,
                          });
                        }}
                      >
                        Удалить из комнаты
                      </button>
                      {confirmation?.kind === "remove" &&
                      confirmation.roomId === room.id &&
                      confirmation.userId === member.user_id ? (
                        <RoomConfirmation
                          title="Удалить участника из комнаты?"
                          description="Его привязка будет снята, а прежняя ссылка-приглашение перестанет действовать."
                          confirmLabel="Да, удалить участника"
                          busy={busy}
                          onCancel={cancelConfirmation}
                          onConfirm={() =>
                            void run(
                              () =>
                                removeRoomMember(
                                  userId,
                                  room.id,
                                  member.user_id,
                                ),
                              (value) => {
                                // The server replaced the invite as well.
                                forgetInvite(userId, value.id);
                                setInvite("");
                                showRoom(value);
                              },
                            )
                          }
                        />
                      ) : null}
                    </>
                  ) : null}
                </div>
              ))}
            </div>
            <h3>Общий план</h3>
            <p>
              {room.trip.destination} · {formatDate(room.trip.startDate)} —{" "}
              {formatDate(room.trip.endDate)}
            </p>
            <div className="room-plan">
              {[...room.trip.events]
                .sort(
                  (a, b) =>
                    instantOf(`${a.date}T${a.time}`, a.timeZone) -
                    instantOf(`${b.date}T${b.time}`, b.timeZone),
                )
                .map((event) => (
                  <article key={event.id}>
                    <small>
                      {eventKinds[event.kind]} · {formatDate(event.date)} ·{" "}
                      {event.time} ({zoneCity(event.timeZone)})
                    </small>
                    <h4>{event.title}</h4>
                    {event.endLocal ? (
                      <p>
                        Окончание: {event.endLocal.replace("T", " ")} (
                        {event.endTimeZone && zoneCity(event.endTimeZone)})
                      </p>
                    ) : null}
                    {event.location ? <p>{event.location}</p> : null}
                    {event.details ? (
                      <p className="room-event-notes">{event.details}</p>
                    ) : null}
                    <small>
                      {event.memberIds
                        .map(
                          (id) =>
                            room.trip.members.find((person) => person.id === id)
                              ?.name,
                        )
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </article>
                ))}
              {!room.trip.events.length ? (
                <p className="muted">События ещё не опубликованы.</p>
              ) : null}
            </div>
            <p className="muted">
              Версия плана: {room.revision}. Оригиналы документов остаются
              личными.
            </p>
            <RoomFiles
              room={room}
              userId={userId}
              busy={busy}
              onAction={roomAction}
              onError={setRoomWarning}
            />
            <RoomLog room={room} userId={userId} />
            {owner ? (
              <>
                <button
                  className="button danger-quiet"
                  disabled={busy}
                  onClick={(event) => {
                    confirmationTrigger.current = event.currentTarget;
                    setConfirmation({ kind: "delete", roomId: room.id });
                  }}
                >
                  Удалить комнату
                </button>
                {confirmation?.kind === "delete" &&
                confirmation.roomId === room.id ? (
                  <RoomConfirmation
                    title="Удалить комнату для всех участников?"
                    description="Личная поездка и документы сохранятся. Доступ участников к общей комнате будет закрыт, а общие расходы удалятся с сервера."
                    confirmLabel="Да, удалить комнату"
                    busy={busy}
                    onCancel={cancelConfirmation}
                    onConfirm={() =>
                      void run(
                        async () => {
                          await removeAllRoomFiles(userId, room);
                          await deleteRoom(userId, room.id);
                          forgetInvite(userId, room.id);
                        },
                        () => {
                          closeRoom();
                          setNotice(
                            "Комната удалена. Личная поездка сохранена.",
                          );
                        },
                      )
                    }
                  />
                ) : null}
              </>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </details>
  );
}
