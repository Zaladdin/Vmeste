import { formatDate, type Trip } from "./model";

const DAY = 86_400_000;
/** A copy older than this is worth refreshing. */
export const STALE_AFTER_DAYS = 14;
/** Reminders become a banner this many days before the trip. */
export const URGENT_BEFORE_DAYS = 7;
/** "Later" hides the banner for this long. */
export const SNOOZE_DAYS = 3;

/** What this device remembers about the trip's last full backup. */
export interface BackupInfo {
  /** When the backup file was created (ms). */
  at?: number;
  /** Trip revision at that moment: a higher revision means newer edits. */
  revision?: number;
  /** The banner stays hidden until then (ms). */
  snoozedUntil?: number;
}

export type BackupLevel = "empty" | "fresh" | "stale" | "changed" | "never";

export interface BackupState {
  level: BackupLevel;
  /** Show the banner in the plan (trip is close and the copy is missing or old). */
  urgent: boolean;
  text: string;
}

export function parseBackupInfo(value: unknown): BackupInfo {
  if (typeof value !== "object" || value === null) return {};
  const raw = value as Record<string, unknown>;
  const time = (x: unknown) =>
    typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined;
  const info: BackupInfo = {};
  const at = time(raw.at);
  const revision = time(raw.revision);
  const snoozedUntil = time(raw.snoozedUntil);
  if (at !== undefined) info.at = at;
  if (revision !== undefined) info.revision = revision;
  if (snoozedUntil !== undefined) info.snoozedUntil = snoozedUntil;
  return info;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Whether the trip needs a fresh full backup. Data lives only in this browser,
 * so the reminder gets louder right before and during the trip.
 */
export function backupState(
  trip: Trip,
  info: BackupInfo,
  documentsCount: number,
  now: number,
  today: string,
): BackupState {
  const hasData =
    trip.events.length > 0 ||
    documentsCount > 0 ||
    (trip.expenses?.length ?? 0) > 0;
  if (!hasData) return { level: "empty", urgent: false, text: "" };

  let level: BackupLevel;
  let text: string;
  if (info.at === undefined) {
    level = "never";
    text = "Резервной копии этой поездки ещё нет.";
  } else if ((trip.revision ?? 0) > (info.revision ?? 0)) {
    level = "changed";
    text = `Копия от ${formatDate(isoDay(info.at))}: после неё план менялся.`;
  } else if (now - info.at > STALE_AFTER_DAYS * DAY) {
    level = "stale";
    text = `Последняя копия — ${Math.floor((now - info.at) / DAY)} дн. назад.`;
  } else {
    level = "fresh";
    text = `Резервная копия сохранена ${formatDate(isoDay(info.at))}.`;
  }

  const soonFrom = isoDay(
    Date.parse(`${trip.startDate}T12:00:00Z`) - URGENT_BEFORE_DAYS * DAY,
  );
  const tripClose = today >= soonFrom && today <= trip.endDate;
  const snoozed = (info.snoozedUntil ?? 0) > now;
  return {
    level,
    urgent: level !== "fresh" && tripClose && !snoozed,
    text,
  };
}
