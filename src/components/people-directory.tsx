"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search, UserRound } from "lucide-react";
import { matchLevelLabels, nameTokens } from "@/lib/person-match";
import {
  deferPair,
  findDuplicates,
  markDifferent,
  mergePairs,
  mergeProfiles,
  profileNames,
  profileTrips,
  type DuplicateCandidate,
  type PeopleDirectory,
} from "@/lib/people-directory";
import type { PeopleSnapshot } from "@/lib/storage";
import { useAccountStorage } from "./account-storage";
import { PersonProfileView, type DirectoryChange } from "./person-profile";
import { RoomConfirmation } from "./room-confirmation";
import "./people-directory.css";

type Pending =
  | { kind: "merge"; ids: [string, string]; keepId: string }
  | { kind: "bulk"; pairs: [string, string][] };

function DuplicateCard({
  candidate,
  snapshot,
  busy,
  pending,
  onPending,
  onChange,
}: {
  candidate: DuplicateCandidate;
  snapshot: PeopleSnapshot;
  busy: boolean;
  pending: Pending | null;
  onPending: (pending: Pending | null) => void;
  onChange: DirectoryChange;
}) {
  const { directory, trips, documentNames } = snapshot;
  const [a, b] = candidate.ids.map((profileId) =>
    directory.people.find((p) => p.id === profileId)!,
  );
  const defaultKeep = b.links.length > a.links.length ? b.id : a.id;
  const open =
    pending?.kind === "merge" &&
    pending.ids[0] === a.id &&
    pending.ids[1] === b.id;
  const keepId = open ? pending.keepId : defaultKeep;
  const describe = (profile: typeof a) => {
    const names = profileNames(profile, trips, documentNames);
    const tripTitles = profileTrips(profile, trips).map((t) => t.title);
    return (
      <div className="duplicate-person">
        <strong>{profile.name}</strong>
        {names.length > 1 ? (
          <small>Также: {names.slice(1).join(", ")}</small>
        ) : null}
        <small>
          {tripTitles.length ? tripTitles.join(", ") : "Без поездок"}
        </small>
      </div>
    );
  };
  return (
    <li className={`duplicate-card level-${candidate.level}`}>
      <div className="duplicate-head">
        <span className="match-badge">{matchLevelLabels[candidate.level]}</span>
        {candidate.deferred ? <span className="muted">Отложено</span> : null}
      </div>
      <div className="duplicate-pair">
        {describe(a)}
        {describe(b)}
      </div>
      <p className="muted">{candidate.reasons.join(" · ")}</p>
      <div className="duplicate-actions">
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() =>
            onPending({ kind: "merge", ids: [a.id, b.id], keepId: defaultKeep })
          }
        >
          Это один человек
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() =>
            void onChange(
              (d) => markDifferent(d, a.id, b.id),
              `${a.name} и ${b.name} отмечены как разные люди.`,
            )
          }
        >
          Разные люди
        </button>
        {!candidate.deferred ? (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() =>
              void onChange((d) => deferPair(d, a.id, b.id), "Пара отложена.")
            }
          >
            Позже
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="duplicate-confirm">
          <label className="field">
            Основной профиль
            <select
              value={keepId}
              disabled={busy}
              onChange={(event) =>
                onPending({
                  kind: "merge",
                  ids: [a.id, b.id],
                  keepId: event.target.value,
                })
              }
            >
              {[a, b].map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name} · записей в поездках: {profile.links.length}
                </option>
              ))}
            </select>
          </label>
          <RoomConfirmation
            title="Объединить в один профиль?"
            description="Все записи в поездках, имена и контакты перейдут к основному профилю. Поездки, события, билеты и документы не меняются. Объединение можно отменить в профиле."
            confirmLabel="Да, объединить"
            busy={busy}
            onCancel={() => onPending(null)}
            onConfirm={async () => {
              const mergeId = keepId === a.id ? b.id : a.id;
              if (
                await onChange(
                  (d) => mergeProfiles(d, keepId, [mergeId], Date.now()),
                  "Профили объединены.",
                )
              )
                onPending(null);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

export function PeopleDirectoryView({
  onOpenTrip,
}: {
  onOpenTrip: (tripId: string) => void;
}) {
  const { loadPeopleDirectory, changePeopleDirectory } = useAccountStorage();
  const [snapshot, setSnapshot] = useState<PeopleSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const next = await loadPeopleDirectory();
      if (alive.current) setSnapshot(next);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Не удалось открыть список участников.",
        );
    }
  }, [loadPeopleDirectory]);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  const change: DirectoryChange = async (apply, message) => {
    if (!snapshot || busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const directory: PeopleDirectory = await changePeopleDirectory(
        snapshot.directory.revision,
        apply,
      );
      if (!alive.current) return true;
      setSnapshot({ ...snapshot, directory });
      setNotice(message);
      return true;
    } catch (failure) {
      if (alive.current) {
        setError(
          failure instanceof Error ? failure.message : "Не удалось сохранить.",
        );
        await reload();
      }
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  if (!snapshot)
    return error ? (
      <p className="form-error" role="alert">
        {error}
      </p>
    ) : (
      <p className="muted" role="status">
        Загружаем участников…
      </p>
    );

  const { directory, trips, documentNames } = snapshot;
  const selected = directory.people.find((p) => p.id === selectedId);
  const messages = (
    <>
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
  if (selected)
    return (
      <>
        {messages}
        <PersonProfileView
          snapshot={snapshot}
          profile={selected}
          busy={busy}
          onChange={change}
          onBack={() => setSelectedId(null)}
          onOpenTrip={onOpenTrip}
        />
      </>
    );

  const candidates = findDuplicates(directory, trips, documentNames);
  const high = candidates.filter((c) => c.level === "high" && !c.deferred);
  const words = nameTokens(query);
  const people = directory.people
    .filter((profile) => {
      if (!words.length) return true;
      const haystack = profileNames(profile, trips, documentNames)
        .flatMap(nameTokens)
        .join(" ");
      return words.every((word) => haystack.includes(word));
    })
    .sort((x, y) => x.name.localeCompare(y.name, "ru"));

  return (
    <div className="people-directory">
      <p className="muted">
        Один человек — один профиль во всех поездках. Повторы предлагаются по
        именам и контактам, но объединяются только после вашего подтверждения.
      </p>
      {messages}
      {candidates.length ? (
        <section aria-label="Возможные повторы">
          <div className="section-row">
            <h3>Возможные повторы · {candidates.length}</h3>
            {high.length > 1 ? (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  setPending({ kind: "bulk", pairs: high.map((c) => c.ids) })
                }
              >
                Объединить все с высокой уверенностью ({high.length})
              </button>
            ) : null}
          </div>
          {pending?.kind === "bulk" ? (
            <RoomConfirmation
              title={`Объединить ${pending.pairs.length} пар с полным совпадением имени?`}
              description="В каждой группе останется профиль с наибольшим числом записей. Каждое объединение можно отменить в профиле."
              confirmLabel="Да, объединить все"
              busy={busy}
              onCancel={() => setPending(null)}
              onConfirm={async () => {
                if (
                  await change(
                    (d) => mergePairs(d, pending.pairs, Date.now()),
                    "Повторы с высокой уверенностью объединены.",
                  )
                )
                  setPending(null);
              }}
            />
          ) : null}
          <ul className="duplicate-list">
            {candidates.map((candidate) => (
              <DuplicateCard
                key={candidate.ids.join(":")}
                candidate={candidate}
                snapshot={snapshot}
                busy={busy}
                pending={pending}
                onPending={setPending}
                onChange={change}
              />
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-label="Участники">
        <div className="section-row">
          <h3>Участники · {directory.people.length}</h3>
          <label className="people-search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              placeholder="Поиск по имени"
              aria-label="Поиск по имени"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {people.length ? (
          <ul className="people-list">
            {people.map((profile) => {
              const tripCount = profileTrips(profile, trips).length;
              return (
                <li key={profile.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setNotice("");
                      setSelectedId(profile.id);
                    }}
                  >
                    <UserRound size={18} aria-hidden />
                    <span>
                      <strong>{profile.name}</strong>
                      <small>
                        {tripCount
                          ? `Поездок: ${tripCount}`
                          : "Сейчас без поездок"}
                        {profile.aliases.length
                          ? ` · также ${profile.aliases.join(", ")}`
                          : ""}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">
            {directory.people.length
              ? "Никого не найдено."
              : "Участники появятся, когда вы добавите людей в поездку или загрузите билеты."}
          </p>
        )}
      </section>
    </div>
  );
}
