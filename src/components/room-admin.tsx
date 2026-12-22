"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, History, Paperclip, Trash2 } from "lucide-react";
import {
  addRoomFile,
  canManageRoom,
  readRoomLog,
  removeRoomFile,
  roomFileLink,
  roomRole,
  setRoomMemberRole,
  type RoomLogEntry,
  type RoomRole,
  type TripRoom,
} from "@/lib/room-client";
import type { RoomAction } from "./room-claims";

export const roleLabels: Record<RoomRole, string> = {
  owner: "Организатор",
  admin: "Администратор",
  viewer: "Читатель",
};

export const roleDescriptions: Record<RoomRole, string> = {
  owner:
    "Вы — организатор: ваши изменения плана приходят участникам сами. Вы назначаете роли и можете удалить комнату.",
  admin:
    "Вы — администратор: связываете людей с аккаунтами, подтверждаете «Это я», меняете ссылку-приглашение, удаляете читателей и управляете файлами.",
  viewer:
    "Вы — читатель: видите общий план и файлы, ведёте общие расходы. Личные поездки других аккаунтов недоступны.",
};

/** Organizer only: admin or reader for one member. */
export function MemberRole({
  room,
  userId,
  memberId,
  busy,
  onAction,
}: {
  room: TripRoom;
  userId: string;
  memberId: string;
  busy: boolean;
  onAction: RoomAction;
}) {
  const member = room.members.find((item) => item.user_id === memberId);
  const role = roomRole(room, memberId);
  if (!member || !role) return null;
  // Without the roles migration the server sends no roles at all.
  if (room.owner_id !== userId || memberId === userId || !member.role)
    return <small className="room-member-role">{roleLabels[role]}</small>;
  return (
    <label className="room-member-role">
      Роль
      <select
        value={role}
        disabled={busy}
        onChange={(event) => {
          const next = event.target.value as "admin" | "viewer";
          onAction(
            () =>
              setRoomMemberRole(userId, room.id, memberId, next, room.revision),
            `Роль изменена: ${roleLabels[next]}.`,
          );
        }}
      >
        <option value="viewer">{roleLabels.viewer}</option>
        <option value="admin">{roleLabels.admin}</option>
      </select>
    </label>
  );
}

/** Whether `userId` may remove `memberId` from the room. */
export function canRemoveMember(
  room: TripRoom,
  userId: string,
  memberId: string,
): boolean {
  if (memberId === userId || memberId === room.owner_id) return false;
  if (room.owner_id === userId) return true;
  return canManageRoom(room, userId) && roomRole(room, memberId) === "viewer";
}

function sizeText(bytes: number): string {
  return bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} МБ`
    : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

/** Files shared in the room: everyone opens, organizer and admins manage. */
export function RoomFiles({
  room,
  userId,
  busy,
  onAction,
  onError,
}: {
  room: TripRoom;
  userId: string;
  busy: boolean;
  onAction: RoomAction;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  if (room.files === undefined) return null;
  const manager = canManageRoom(room, userId);
  const open = async (file: NonNullable<TripRoom["files"]>[number]) => {
    const viewer = window.open("", "_blank");
    try {
      const url = await roomFileLink(userId, room.id, file);
      if (viewer) viewer.location.href = url;
      else window.location.assign(url);
    } catch (failure) {
      viewer?.close();
      onError(
        failure instanceof Error ? failure.message : "Не удалось открыть файл.",
      );
    }
  };
  return (
    <section className="room-files" aria-label="Файлы комнаты">
      <h3>
        <Paperclip size={18} aria-hidden /> Файлы комнаты
      </h3>
      <p className="muted">
        Файлы хранятся в закрытом хранилище. Ссылка на открытие действует одну
        минуту и только для участников комнаты.
      </p>
      {room.files.length ? (
        <ul className="room-file-list">
          {room.files.map((file) => (
            <li key={file.id}>
              <button
                type="button"
                className="link-button"
                onClick={() => void open(file)}
              >
                <FileText size={16} aria-hidden /> {file.name}
              </button>
              <small>{sizeText(file.size)}</small>
              {manager ? (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  aria-label={`Удалить файл ${file.name}`}
                  onClick={() =>
                    onAction(
                      () => removeRoomFile(userId, room.id, file),
                      `Файл «${file.name}» удалён.`,
                    )
                  }
                >
                  <Trash2 size={16} aria-hidden /> Удалить
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Файлов пока нет.</p>
      )}
      {manager ? (
        <>
          <input
            ref={input}
            type="file"
            hidden
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file)
                onAction(
                  () => addRoomFile(userId, room.id, file),
                  `Файл «${file.name}» добавлен в комнату.`,
                );
            }}
          />
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Paperclip size={16} /> Добавить файл (PDF или фото до 20 МБ)
          </button>
        </>
      ) : null}
    </section>
  );
}

const actionText: Record<RoomLogEntry["action"], string> = {
  room_created: "создал(а) комнату",
  member_joined: "вошёл(ла) по приглашению",
  member_left: "вышел(ла) из комнаты",
  member_removed: "удалил(а) участника",
  role_changed: "изменил(а) роль",
  person_linked: "связал(а) человека с аккаунтом",
  person_unlinked: "снял(а) привязку",
  claim_made: "отправил(а) запрос «Это я»",
  claim_closed: "закрыл(а) запрос «Это я»",
  plan_published: "опубликовал(а) план",
  invite_rotated: "заменил(а) ссылку-приглашение",
  file_added: "добавил(а) файл",
  file_removed: "удалил(а) файл",
};

/** One readable line of the log, using member names and plan people. */
export function logLine(room: TripRoom, entry: RoomLogEntry): string {
  const who = (id: string | null) => {
    if (!id) return "Система";
    const member = room.members.find((m) => m.user_id === id);
    return (
      member?.display_name ??
      (id === room.owner_id ? "Организатор" : `Аккаунт ${id.slice(0, 8)}`)
    );
  };
  const person = entry.person_id
    ? (room.trip.members.find((p) => p.id === entry.person_id)?.name ??
      entry.person_id)
    : null;
  const parts = [`${who(entry.actor)} ${actionText[entry.action]}`];
  if (entry.subject && entry.subject !== entry.actor)
    parts.push(`— ${who(entry.subject)}`);
  if (person) parts.push(`(${person})`);
  const { role, name } = entry.details;
  if (role === "admin" || role === "viewer")
    parts.push(`→ ${roleLabels[role]}`);
  if (typeof name === "string") parts.push(`«${name}»`);
  return parts.join(" ");
}

/** The plan is published after every edit: show a run of them as one line. */
export function groupLog(
  entries: RoomLogEntry[],
): { entry: RoomLogEntry; times: number }[] {
  return entries.reduce<{ entry: RoomLogEntry; times: number }[]>(
    (groups, entry) => {
      const last = groups.at(-1);
      return last &&
        entry.action === "plan_published" &&
        last.entry.action === entry.action &&
        last.entry.actor === entry.actor
        ? [...groups.slice(0, -1), { ...last, times: last.times + 1 }]
        : [...groups, { entry, times: 1 }];
    },
    [],
  );
}

/** Organizer and admins: the room's action log, loaded on demand. */
export function RoomLog({ room, userId }: { room: TripRoom; userId: string }) {
  const [entries, setEntries] = useState<RoomLogEntry[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const revision = room.revision;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    readRoomLog(userId, room.id)
      .then((value) => {
        if (alive) setEntries(value);
      })
      .catch((failure: unknown) => {
        if (alive)
          setError(
            failure instanceof Error
              ? failure.message
              : "Не удалось загрузить журнал.",
          );
      });
    return () => {
      alive = false;
    };
  }, [open, userId, room.id, revision]);
  if (room.files === undefined || !canManageRoom(room, userId)) return null;
  return (
    <details
      className="room-log"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <History size={16} aria-hidden /> Журнал действий
      </summary>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : !entries ? (
        <p className="muted" role="status">
          Загружаем журнал…
        </p>
      ) : entries.length ? (
        <ol>
          {groupLog(entries).map(({ entry, times }) => (
            <li key={entry.id}>
              <time dateTime={entry.created_at}>
                {new Date(entry.created_at).toLocaleString("ru-RU", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>{" "}
              {logLine(room, entry)}
              {times > 1 ? ` · изменений подряд: ${times}` : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">Записей пока нет.</p>
      )}
    </details>
  );
}
