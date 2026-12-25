"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, LocateFixed, MapPinned, UserPlus } from "lucide-react";
import type { SharingSession } from "@/lib/location-sharing";
import { mapLink } from "@/lib/model";
import {
  accuracyText,
  ageText,
  distanceText,
  STALE_PLACE_MS,
} from "@/lib/room-locations";
import { initials } from "./atlas-chrome";
import { PeopleMap, type LocatedPerson } from "./people-map";
import type { Locations } from "./use-locations";
import "./where.css";

const DURATIONS = [
  { minutes: 60, label: "1 час" },
  { minutes: 8 * 60, label: "8 часов" },
  { minutes: 24 * 60, label: "Сутки" },
];
/** Ages of the places are counted again. */
const CLOCK_MS = 20_000;

/** "18:30", with the day once it is not today. */
export function endText(expiresAt: number, now: number): string {
  const end = new Date(expiresAt);
  const time = end.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return end.toDateString() === new Date(now).toDateString()
    ? time
    : `${time}, ${end.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** On every other screen: the person must not forget that they are visible. */
export function SharingNotice({
  session,
  onOpen,
  onStop,
}: {
  session?: SharingSession;
  /** Not given where there is nothing more to open. */
  onOpen?: () => void;
  onStop: () => void;
}) {
  if (!session || session.phase === "stopping") return null;
  const text = (
    <>
      <LocateFixed size={18} aria-hidden="true" />
      <span>
        {session.phase === "on"
          ? `Друзья видят, где вы, до ${endText(session.expiresAt, Date.now())}`
          : "Друзья уже могут видеть, где вы"}
      </span>
    </>
  );
  return (
    <div className="where-sharing-notice">
      {onOpen ? (
        <button type="button" onClick={onOpen}>
          {text}
        </button>
      ) : (
        <p>{text}</p>
      )}
      <button type="button" className="where-stop" onClick={onStop}>
        Выключить
      </button>
    </div>
  );
}

/** The switch: for how long, who sees it, and off again. */
function OwnPlace({
  tripTitle,
  tripId,
  own,
  locations,
  now,
}: {
  tripTitle: string;
  tripId: string;
  /** The friends see a place of this person. */
  own: boolean;
  locations: Locations;
  now: number;
}) {
  const [minutes, setMinutes] = useState(DURATIONS[1].minutes);
  const { session, starting } = locations;
  const here = session?.tripId === tripId;
  if (session?.phase === "stopping")
    return (
      <p className="where-card" role="status">
        Новое место больше не отправляется. Последнее исчезнет у друзей, как
        только появится связь.
      </p>
    );
  if (session?.phase === "on" && here)
    return (
      <div className="where-card">
        <p>
          <strong>Вас видят до {endText(session.expiresAt, now)}.</strong> Место
          обновляется, пока приложение открыто. Если его свернуть, друзья увидят
          последнее место и его время.
        </p>
        {locations.needsTap ? (
          <button
            type="button"
            className="button primary"
            onClick={() => void locations.refresh()}
          >
            Обновить моё место
          </button>
        ) : null}
        <button
          type="button"
          className="button secondary"
          onClick={() => void locations.stop()}
        >
          Больше не показывать
        </button>
      </div>
    );
  return (
    <div className="where-card">
      {own ? (
        <>
          <p>
            {session?.phase === "starting"
              ? "Друзья уже могут видеть, где вы."
              : "Ваше место показывает другое ваше устройство."}
          </p>
          <button
            type="button"
            className="button secondary"
            onClick={() => void locations.stop()}
          >
            Больше не показывать
          </button>
        </>
      ) : null}
      <p>
        Покажите друзьям, где вы. Это увидят только те, кто вошёл в эту поездку.
        Выключить можно в любой момент.
      </p>
      {session?.phase === "on" ? (
        <p>
          Сейчас ваше место видно в поездке «{session.tripTitle}». Если включить
          здесь, там оно пропадёт.
        </p>
      ) : null}
      <fieldset className="where-duration" disabled={starting}>
        <legend>Показывать</legend>
        {DURATIONS.map((option) => (
          <label key={option.minutes}>
            <input
              type="radio"
              name="where-duration"
              checked={minutes === option.minutes}
              onChange={() => setMinutes(option.minutes)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        className="button primary"
        disabled={starting || !locations.canShare}
        onClick={() => void locations.start(tripTitle, minutes)}
      >
        <LocateFixed size={18} aria-hidden="true" />
        {starting ? "Определяем место…" : "Показать, где я"}
      </button>
    </div>
  );
}

/** Who of the people in the trip is where. */
export function Where({
  tripId,
  tripTitle,
  userId,
  locations,
  onInvite,
}: {
  tripId: string;
  tripTitle: string;
  userId: string | undefined;
  locations: Locations;
  onInvite: () => void;
}) {
  const now = useNow();
  const [focus, setFocus] = useState<{ userId: string }>();
  const { status, places } = locations;
  const me = userId ?? "";
  const people = useMemo(
    () =>
      places
        // An answer kept while offline may have run out.
        .map((person) =>
          person.place && person.place.expiresAt <= now
            ? { ...person, place: undefined }
            : person,
        )
        .sort(
          (a, b) =>
            Number(b.userId === me) - Number(a.userId === me) ||
            Number(!!b.place) - Number(!!a.place) ||
            a.name.localeCompare(b.name, "ru"),
        ),
    [places, now, me],
  );
  const located = useMemo(
    () => people.filter((person): person is LocatedPerson => !!person.place),
    [people],
  );
  const own = located.find((person) => person.userId === me);
  /** This trip's switch is on screen and already says that they are seen. */
  const ownSwitch =
    (status === "ready" || status === "offline") &&
    locations.session?.tripId === tripId &&
    locations.session.phase === "on";
  // The switch is replaced by its opposite: the keyboard stays in the section.
  const section = useRef<HTMLElement>(null);
  const phase = locations.session?.phase;
  const before = useRef(phase);
  useEffect(() => {
    if (before.current !== phase && document.activeElement === document.body)
      section.current?.focus({ preventScroll: true });
    before.current = phase;
  }, [phase]);

  return (
    <section className="where" aria-label="Кто где" ref={section} tabIndex={-1}>
      <div className="travel-section-heading">
        <h2>Кто где</h2>
      </div>
      {ownSwitch ? null : (
        <SharingNotice
          session={locations.session}
          onStop={() => void locations.stop()}
        />
      )}
      {status === "none" ? (
        <div className="where-card">
          <p>
            Здесь видно, где сейчас ваши друзья. Сначала пригласите их в
            поездку.
          </p>
          <button type="button" className="button primary" onClick={onInvite}>
            <UserPlus size={18} aria-hidden="true" /> Пригласить друзей
          </button>
        </div>
      ) : status === "not-ready" ? (
        <p className="where-card" role="status">
          Экран «Кто где» ещё не подключён: нужно применить миграцию
          room_locations в Supabase.
        </p>
      ) : status === "checking" ? (
        <p role="status">Узнаём, кто где…</p>
      ) : (
        <>
          {status === "offline" ? (
            <p className="where-card" role="status">
              Нет связи.{" "}
              {places.length
                ? "Показаны места, которые пришли раньше."
                : "Места друзей появятся, когда вернётся интернет."}
            </p>
          ) : null}
          {status === "ready" || locations.session ? (
            <OwnPlace
              tripId={tripId}
              tripTitle={tripTitle}
              own={Boolean(own)}
              locations={locations}
              now={now}
            />
          ) : null}
          {locations.error ? (
            <p className="form-error" role="alert">
              {locations.error}
            </p>
          ) : null}
          {located.length ? (
            <PeopleMap people={located} me={me} now={now} focus={focus} />
          ) : null}
          <ul className="where-people">
            {people.map(({ userId: id, name, place }) => {
              const details = place
                ? [
                    ageText(place.measuredAt, now),
                    own &&
                    id !== me &&
                    now - own.place.measuredAt <= STALE_PLACE_MS
                      ? distanceText(own.place, place)
                      : "",
                    accuracyText(place.accuracy),
                    now - place.measuredAt > STALE_PLACE_MS
                      ? "могло измениться"
                      : "",
                  ].filter(Boolean)
                : [id === me ? "Вас не видно" : "Не показывает место"];
              const text = (
                <>
                  <span className="where-avatar" aria-hidden="true">
                    {initials(name)}
                  </span>
                  <span>
                    <strong>{id === me ? `${name} (вы)` : name}</strong>
                    <small>{details.join(" · ")}</small>
                  </span>
                </>
              );
              return (
                <li key={id} className={place ? undefined : "hidden-place"}>
                  {place ? (
                    <>
                      <button
                        type="button"
                        title="Показать на карте"
                        onClick={() => setFocus({ userId: id })}
                      >
                        {text}
                      </button>
                      <a
                        className="icon-button"
                        href={mapLink(`${place.lat},${place.lon}`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Открыть в Google Картах: ${name}`}
                        title="Открыть в Google Картах"
                      >
                        <ExternalLink size={20} aria-hidden="true" />
                      </a>
                    </>
                  ) : (
                    <div>{text}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {status === "ready" && people.length === 1 ? (
            <button type="button" className="text-button" onClick={onInvite}>
              <UserPlus size={16} aria-hidden="true" /> Друзья ещё не вошли в
              поездку. Пригласить
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** From the people of the trip to the places they are at. */
export function WhereLink({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="section-costs" onClick={onOpen}>
      <MapPinned size={18} aria-hidden="true" />
      Кто где сейчас
    </button>
  );
}
