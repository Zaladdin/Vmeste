"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Building2, Search, Unlink } from "lucide-react";
import {
  createCityResolver,
  joinCities,
  separateCity,
  spellingKey,
  type CityDirectory,
} from "@/lib/cities";
import {
  buildCityIndex,
  cityDay,
  directoryPersonOf,
  listCities,
  type CitySummary,
} from "@/lib/city-overview";
import { formatDate } from "@/lib/model";
import type { PeopleSnapshot } from "@/lib/storage";
import { useAccountStorage } from "./account-storage";
import { CityDayView } from "./city-day-view";
import "./people-directory.css";
import "./cities.css";

const short = (day: string) =>
  formatDate(day, { day: "numeric", month: "short" });

function dateRange(summary: CitySummary): string {
  return summary.firstDay === summary.lastDay
    ? short(summary.firstDay)
    : `${short(summary.firstDay)} – ${short(summary.lastDay)}`;
}

function todayIn(days: string[]): string {
  const today = new Date().toISOString().slice(0, 10);
  return days.includes(today) ? today : days[0];
}

function JoinCity({
  current,
  others,
  busy,
  onJoin,
}: {
  current: CitySummary;
  others: CitySummary[];
  busy: boolean;
  onJoin: (other: CitySummary) => void;
}) {
  const [otherKey, setOtherKey] = useState("");
  const other = others.find((item) => item.city.key === otherKey);
  if (!others.length) return null;
  return (
    <div className="city-join">
      <label>
        Это тот же город, что и…
        <select
          value={otherKey}
          disabled={busy}
          onChange={(event) => setOtherKey(event.target.value)}
        >
          <option value="">Выберите город</option>
          {others.map((item) => (
            <option key={item.city.key} value={item.city.key}>
              {item.spellings.join(" / ")}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button secondary"
        disabled={busy || !other}
        onClick={() => other && onJoin(other)}
      >
        Объединить под именем «{current.city.name}»
      </button>
    </div>
  );
}

/** All cities of the account's trips and one city's day. */
export function CitiesView({
  onOpenTrip,
}: {
  onOpenTrip: (tripId: string) => void;
}) {
  const { loadPeopleDirectory, loadCityDirectory, changeCityDirectory } =
    useAccountStorage();
  const [people, setPeople] = useState<PeopleSnapshot | null>(null);
  const [cities, setCities] = useState<CityDirectory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<{ key: string; day: string } | null>(
    null,
  );
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const [nextPeople, nextCities] = await Promise.all([
        loadPeopleDirectory(),
        loadCityDirectory(),
      ]);
      if (!alive.current) return;
      setPeople(nextPeople);
      setCities(nextCities);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Не удалось открыть города.",
        );
    }
  }, [loadPeopleDirectory, loadCityDirectory]);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  const view = useMemo(() => {
    if (!people || !cities) return null;
    const resolver = createCityResolver(cities);
    const index = buildCityIndex(
      people.trips,
      resolver,
      directoryPersonOf(people.directory, people.trips),
    );
    return { resolver, index, summaries: listCities(index) };
  }, [people, cities]);

  const change = async (
    apply: (directory: CityDirectory) => CityDirectory,
    message: string,
    nextName?: string,
  ) => {
    if (!cities || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await changeCityDirectory(cities.revision, apply);
      if (!alive.current) return;
      setCities(saved);
      setNotice(message);
      if (selected && nextName) {
        const key = createCityResolver(saved).resolve(nextName)?.key;
        if (key) setSelected({ ...selected, key });
      } else setSelected(null);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error ? failure.message : "Не удалось сохранить.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  if (!view)
    return error ? (
      <p className="form-error" role="alert">
        {error}
      </p>
    ) : (
      <p className="muted" role="status">
        Собираем города…
      </p>
    );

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
  const current = view.summaries.find((s) => s.city.key === selected?.key);

  if (current && selected) {
    const day = current.days.includes(selected.day)
      ? selected.day
      : todayIn(current.days);
    const groupId = current.city.key.startsWith("user:")
      ? current.city.key.slice(5)
      : null;
    return (
      <div className="people-directory city-view">
        <button
          type="button"
          className="button secondary"
          onClick={() => setSelected(null)}
        >
          <ArrowLeft size={18} /> Все города
        </button>
        {messages}
        <div>
          <h3>{current.city.name}</h3>
          {current.spellings.length > 1 ? (
            <p className="muted">
              Написания: {current.spellings.slice(1).join(", ")}
            </p>
          ) : null}
        </div>
        <div className="city-days" role="tablist" aria-label="Дни">
          {current.days.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={item === day}
              className={item === day ? "active" : undefined}
              onClick={() => setSelected({ key: current.city.key, day: item })}
            >
              {short(item)}
            </button>
          ))}
        </div>
        <CityDayView
          day={cityDay(view.index, current.city.key, day)}
          onOpenTrip={onOpenTrip}
        />
        <section className="city-section" aria-label="Написания города">
          <h4>Написания</h4>
          <JoinCity
            current={current}
            others={view.summaries.filter((s) => s !== current)}
            busy={busy}
            onJoin={(other) =>
              void change(
                (dir) =>
                  joinCities(
                    dir,
                    [...current.spellings, ...other.spellings],
                    current.city.name,
                    Date.now(),
                  ),
                `«${other.city.name}» теперь считается городом «${current.city.name}».`,
                current.city.name,
              )
            }
          />
          {groupId ? (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() =>
                void change(
                  (dir) => separateCity(dir, groupId),
                  "Написания снова считаются отдельно.",
                )
              }
            >
              <Unlink size={16} /> Разделить написания
            </button>
          ) : null}
        </section>
      </div>
    );
  }

  const words = spellingKey(query);
  const shown = view.summaries.filter(
    (s) => !words || s.spellings.some((n) => spellingKey(n).includes(words)),
  );
  return (
    <div className="people-directory">
      <p className="muted">
        Города всех поездок. Разные написания одного города («Munich»,
        «München», «MUC») собраны вместе; остальные можно объединить вручную.
      </p>
      {messages}
      <section aria-label="Города">
        <div className="section-row">
          <h3>Города · {view.summaries.length}</h3>
          <label className="people-search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              placeholder="Поиск города"
              aria-label="Поиск города"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {shown.length ? (
          <ul className="people-list">
            {shown.map((summary) => (
              <li key={summary.city.key}>
                <button
                  type="button"
                  onClick={() => {
                    setNotice("");
                    setSelected({
                      key: summary.city.key,
                      day: todayIn(summary.days),
                    });
                  }}
                >
                  <Building2 size={18} aria-hidden />
                  <span>
                    <strong>{summary.city.name}</strong>
                    <small>
                      {dateRange(summary)} · людей: {summary.people}
                      {summary.spellings.length > 1
                        ? ` · также ${summary.spellings.slice(1).join(", ")}`
                        : ""}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            {view.summaries.length
              ? "Ничего не найдено."
              : "Города появятся, когда в поездках будут переезды вида «Баку → Стамбул» или адреса с названием города."}
          </p>
        )}
      </section>
    </div>
  );
}
