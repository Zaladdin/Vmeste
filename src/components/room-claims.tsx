"use client";

import { useState } from "react";
import { UserCheck } from "lucide-react";
import { matchLevelLabels } from "@/lib/person-match";
import {
  canManageRoom,
  claimRoomPerson,
  resolveRoomClaim,
  type TripRoom,
} from "@/lib/room-client";
import {
  claimMatch,
  selfStatus,
  selfSuggestions,
  unlinkedPeople,
} from "@/lib/room-identity";

export type RoomAction = (
  task: () => Promise<TripRoom>,
  notice: string,
) => void;

/** For a member: "Is this you?" and the state of their own request. */
export function SelfClaim({
  room,
  userId,
  busy,
  onAction,
}: {
  room: TripRoom;
  userId: string;
  busy: boolean;
  onAction: RoomAction;
}) {
  const [manual, setManual] = useState("");
  // Without the room-claims migration the server sends no claims at all.
  if (room.claims === undefined) return null;
  const status = selfStatus(room, userId);
  if (status.kind === "owner") return null;
  if (status.kind === "linked")
    return (
      <p className="room-self" role="status">
        <UserCheck size={18} aria-hidden /> Вы в плане:{" "}
        <strong>{status.name}</strong>.
      </p>
    );
  const claim = (personId: string, name: string) =>
    onAction(
      () => claimRoomPerson(userId, room.id, personId),
      `Запрос отправлен. Организатор подтвердит, что вы — ${name}.`,
    );
  if (status.kind === "pending")
    return (
      <section className="room-self" aria-label="Запрос «Это я»">
        <p>
          Вы отметили, что вы — <strong>{status.name}</strong>. Ждём
          подтверждения организатора: до него билеты и план этого человека не
          связаны с вашим аккаунтом.
        </p>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() =>
            onAction(
              () => claimRoomPerson(userId, room.id, null),
              "Запрос отменён.",
            )
          }
        >
          Отменить запрос
        </button>
      </section>
    );

  const myName = room.members.find((m) => m.user_id === userId)?.display_name;
  const suggestions = selfSuggestions(room, myName ? [myName] : []);
  const people = unlinkedPeople(room);
  if (!people.length) return null;
  return (
    <section className="room-self" aria-label="Это вы?">
      <h3>Это вы?</h3>
      {!myName ? (
        <p className="muted">
          Укажите выше своё имя в комнате — подскажем, кто вы в плане поездки.
        </p>
      ) : suggestions.length ? (
        <ul className="room-suggestions">
          {suggestions.map((item) => (
            <li key={item.personId}>
              <span>
                <strong>{item.name}</strong>
                <small>
                  {matchLevelLabels[item.level]} · {item.reasons.join(", ")}
                </small>
              </span>
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={() => claim(item.personId, item.name)}
              >
                Да, это я
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">
          Похожих имён в плане нет. Найдите себя в списке ниже.
        </p>
      )}
      <div className="room-link">
        <label>
          Найти себя в списке
          <select
            value={manual}
            disabled={busy}
            onChange={(event) => setManual(event.target.value)}
          >
            <option value="">Выберите себя</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button secondary"
          disabled={busy || !manual}
          onClick={() =>
            claim(manual, people.find((p) => p.id === manual)?.name ?? "")
          }
        >
          Это я
        </button>
      </div>
      <p className="muted">
        Организатор подтвердит запрос. Новый участник при этом не создаётся: ваш
        аккаунт связывается с уже существующей записью из билетов.
      </p>
    </section>
  );
}

/** For the organizer and admins: others' "this is me" requests to confirm or decline. */
export function ClaimRequests({
  room,
  userId,
  busy,
  onAction,
}: {
  room: TripRoom;
  userId: string;
  busy: boolean;
  onAction: RoomAction;
}) {
  const claims = (room.claims ?? []).filter((c) => c.user_id !== userId);
  if (!canManageRoom(room, userId) || !claims.length) return null;
  return (
    <section className="room-claims" aria-label="Запросы «Это я»">
      <h3>Запросы «Это я» · {claims.length}</h3>
      <ul className="room-suggestions">
        {claims.map((claim) => {
          const member = room.members.find((m) => m.user_id === claim.user_id);
          const person = room.trip.members.find(
            (p) => p.id === claim.person_id,
          );
          const match = claimMatch(room, claim);
          const who =
            member?.display_name ?? `Аккаунт ${claim.user_id.slice(0, 8)}`;
          return (
            <li key={claim.user_id}>
              <span>
                <strong>
                  {who} → {person?.name ?? claim.person_id}
                </strong>
                <small>
                  {match
                    ? `${matchLevelLabels[match.level]} · ${match.reasons.join(", ")}`
                    : "Имя в комнате не похоже на имя в плане — проверьте лично."}
                </small>
              </span>
              <span className="room-claim-actions">
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    onAction(
                      () =>
                        resolveRoomClaim(
                          userId,
                          room.id,
                          claim.user_id,
                          true,
                          room.revision,
                        ),
                      `Аккаунт «${who}» привязан к участнику «${person?.name ?? ""}».`,
                    )
                  }
                >
                  Подтвердить
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    onAction(
                      () =>
                        resolveRoomClaim(
                          userId,
                          room.id,
                          claim.user_id,
                          false,
                          room.revision,
                        ),
                      "Запрос отклонён.",
                    )
                  }
                >
                  Отклонить
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
