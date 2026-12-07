"use client";

import { useState } from "react";
import { ArrowLeft, Route, TriangleAlert, Undo2 } from "lucide-react";
import { eventKinds, formatDate } from "@/lib/model";
import { buildItinerary } from "@/lib/itinerary";
import {
  canUndoMerge,
  profileNames,
  profileTrips,
  repeatedInTrips,
  separateMember,
  undoMerge,
  updateProfile,
  type PeopleDirectory,
  type PersonProfile,
} from "@/lib/people-directory";
import type { PeopleSnapshot } from "@/lib/storage";
import { RoomConfirmation } from "./room-confirmation";

export type DirectoryChange = (
  change: (directory: PeopleDirectory) => PeopleDirectory,
  notice: string,
) => Promise<boolean>;

const lines = (value: string) =>
  value
    .split(/[\n,;]/u)
    .map((item) => item.trim())
    .filter(Boolean);

function ProfileEditor({
  profile,
  busy,
  onChange,
  onDone,
}: {
  profile: PersonProfile;
  busy: boolean;
  onChange: DirectoryChange;
  onDone: () => void;
}) {
  const [form, setForm] = useState({
    name: profile.name,
    aliases: profile.aliases.join("\n"),
    emails: profile.emails.join("\n"),
    phones: profile.phones.join("\n"),
    notes: profile.notes,
  });
  const field = (key: keyof typeof form) => ({
    value: form[key],
    disabled: busy,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setForm((current) => ({ ...current, [key]: event.target.value })),
  });
  return (
    <form
      className="person-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        const saved = await onChange(
          (directory) =>
            updateProfile(
              directory,
              profile.id,
              {
                name: form.name.trim(),
                aliases: lines(form.aliases),
                emails: lines(form.emails),
                phones: lines(form.phones),
                notes: form.notes,
              },
              Date.now(),
            ),
          "Профиль сохранён.",
        );
        if (saved) onDone();
      }}
    >
      <label className="field">
        Имя в справочнике
        <input required maxLength={120} {...field("name")} />
      </label>
      <label className="field">
        Другие написания имени
        <textarea rows={2} {...field("aliases")} />
        <small>По одному в строке. Используются для поиска повторов.</small>
      </label>
      <div className="form-grid">
        <label className="field">
          Электронная почта
          <textarea rows={2} {...field("emails")} />
        </label>
        <label className="field">
          Телефон
          <textarea rows={2} {...field("phones")} />
        </label>
      </div>
      <label className="field">
        Заметки
        <textarea rows={3} maxLength={4000} {...field("notes")} />
        <small>
          Контакты и заметки хранятся только в этом браузере и не попадают в
          комнаты. Паспортные данные сюда не записывайте.
        </small>
      </label>
      <div className="form-actions">
        <button type="button" className="button secondary" onClick={onDone}>
          Отмена
        </button>
        <button type="submit" className="button primary" disabled={busy}>
          Сохранить
        </button>
      </div>
    </form>
  );
}

export function PersonProfileView({
  snapshot,
  profile,
  busy,
  onChange,
  onBack,
  onOpenTrip,
}: {
  snapshot: PeopleSnapshot;
  profile: PersonProfile;
  busy: boolean;
  onChange: DirectoryChange;
  onBack: () => void;
  onOpenTrip: (tripId: string) => void;
}) {
  const { directory, trips, documentNames } = snapshot;
  const [editing, setEditing] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const itinerary = buildItinerary(profile.links, trips);
  const names = profileNames(profile, trips, documentNames);
  const repeated = repeatedInTrips(profile, trips);
  const history = directory.history.filter((r) => r.keepId === profile.id);
  return (
    <div className="person-profile">
      <button type="button" className="button secondary" onClick={onBack}>
        <ArrowLeft size={18} /> Все участники
      </button>
      <header className="person-profile-head">
        <h3>{profile.name}</h3>
        <p className="muted">
          {profileTrips(profile, trips).length} поезд. ·{" "}
          {names.length > 1
            ? `Также: ${names.slice(1).join(", ")}`
            : "Других написаний нет"}
        </p>
        {!editing ? (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            Изменить профиль
          </button>
        ) : null}
      </header>
      {editing ? (
        <ProfileEditor
          profile={profile}
          busy={busy}
          onChange={onChange}
          onDone={() => setEditing(false)}
        />
      ) : (
        <dl className="person-contacts">
          {profile.emails.length ? (
            <>
              <dt>Почта</dt>
              <dd>{profile.emails.join(", ")}</dd>
            </>
          ) : null}
          {profile.phones.length ? (
            <>
              <dt>Телефон</dt>
              <dd>{profile.phones.join(", ")}</dd>
            </>
          ) : null}
          {profile.notes ? (
            <>
              <dt>Заметки</dt>
              <dd className="person-notes">{profile.notes}</dd>
            </>
          ) : null}
        </dl>
      )}

      <section aria-label="Маршрут">
        <h4>
          <Route size={18} /> Маршрут
        </h4>
        {itinerary.route.length ? (
          <p className="person-route">
            {itinerary.route.map((city, index) => (
              <span key={index} className={city ? undefined : "route-gap"}>
                {city ?? "разрыв"}
              </span>
            ))}
          </p>
        ) : (
          <p className="muted">
            Перелётов и переездов с городами в названии («Баку → Стамбул») пока
            нет.
          </p>
        )}
        {itinerary.warnings.length || repeated.length ? (
          <ul className="person-warnings">
            {repeated.map((trip) => (
              <li key={`repeat-${trip.id}`}>
                <TriangleAlert size={16} /> В поездке «{trip.title}» человек
                записан несколько раз. Объедините записи во вкладке «Люди» этой
                поездки.
              </li>
            ))}
            {itinerary.warnings.map((warning, index) => (
              <li key={index}>
                <TriangleAlert size={16} /> {warning.message}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section aria-label="Расписание">
        <h4>Расписание по всем поездкам</h4>
        {itinerary.items.length ? (
          <ol className="person-timeline">
            {itinerary.items.map((item) => (
              <li key={`${item.tripId}-${item.event.id}`}>
                <time>
                  {formatDate(item.event.date, {
                    day: "numeric",
                    month: "short",
                  })}{" "}
                  {item.event.time}
                </time>
                <div>
                  <strong>{item.event.title}</strong>
                  <small>
                    {eventKinds[item.event.kind]}
                    {item.event.endLocal
                      ? ` · до ${formatDate(item.event.endLocal.slice(0, 10), { day: "numeric", month: "short" })} ${item.event.endLocal.slice(11)}`
                      : ""}
                    {" · "}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => onOpenTrip(item.tripId)}
                    >
                      {item.tripTitle}
                    </button>
                  </small>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">Человек пока не отмечен ни в одном событии.</p>
        )}
      </section>

      <section aria-label="Записи в поездках">
        <h4>Записи в поездках</h4>
        <ul className="person-links">
          {profile.links.map((link) => {
            const trip = trips.find((item) => item.id === link.tripId);
            const member = trip?.members.find((m) => m.id === link.memberId);
            if (!trip || !member) return null;
            return (
              <li key={`${link.tripId}-${link.memberId}`}>
                <span>
                  {member.name} · {trip.title}
                </span>
                {profile.links.length > 1 ? (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() =>
                      void onChange(
                        (d) =>
                          separateMember(
                            d,
                            profile.id,
                            link,
                            member.name,
                            Date.now(),
                          ),
                        `«${member.name}» из поездки «${trip.title}» теперь отдельный человек.`,
                      )
                    }
                  >
                    Это другой человек
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {history.length ? (
        <section aria-label="История объединений">
          <h4>История объединений</h4>
          <ul className="person-links">
            {history.map((record) => (
              <li key={record.id}>
                <span>
                  {new Date(record.at).toLocaleString("ru-RU")}:{" "}
                  {record.before
                    .filter((p) => p.id !== record.keepId)
                    .map((p) => p.name)
                    .join(", ")}
                </span>
                {canUndoMerge(directory, record.id) ? (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() => setUndoId(record.id)}
                  >
                    <Undo2 size={16} /> Отменить
                  </button>
                ) : null}
                {undoId === record.id ? (
                  <RoomConfirmation
                    title="Отменить объединение?"
                    description="Профили снова станут отдельными. Поездки, события и документы не изменятся."
                    confirmLabel="Да, разделить"
                    busy={busy}
                    onCancel={() => setUndoId(null)}
                    onConfirm={async () => {
                      if (
                        await onChange(
                          (d) => undoMerge(d, record.id, Date.now()),
                          "Объединение отменено.",
                        )
                      )
                        setUndoId(null);
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
