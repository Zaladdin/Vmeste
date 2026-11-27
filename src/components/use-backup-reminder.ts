"use client";
import { useEffect, useState } from "react";
import type { Trip } from "@/lib/model";
import {
  backupState,
  SNOOZE_DAYS,
  type BackupInfo,
} from "@/lib/backup-reminder";
import type { AccountStorage } from "@/lib/storage";

const DAY = 86_400_000;

/**
 * Backup status of the open trip: loads what this device remembers, records
 * a fresh backup and snoozes the banner. Storage failures never block a copy.
 */
export function useBackupReminder(
  trip: Trip | undefined,
  documentsCount: number,
  today: string,
  storage: Pick<AccountStorage, "getBackupInfo" | "updateBackupInfo">,
) {
  const { getBackupInfo, updateBackupInfo } = storage;
  const tripId = trip?.id ?? "";
  const [info, setInfo] = useState<BackupInfo>({});
  useEffect(() => {
    let cancelled = false;
    setInfo({});
    if (tripId)
      getBackupInfo(tripId)
        .then((saved) => {
          if (!cancelled) setInfo(saved);
        })
        .catch(() => {
          /* Without the record the reminder just asks for a copy. */
        });
    return () => {
      cancelled = true;
    };
  }, [tripId, getBackupInfo]);

  function save(patch: BackupInfo) {
    if (!tripId) return;
    setInfo((current) => ({ ...current, ...patch }));
    void updateBackupInfo(tripId, patch).catch(() => undefined);
  }

  return {
    state: trip
      ? backupState(trip, info, documentsCount, Date.now(), today)
      : null,
    /** Call after a backup file was created for this trip. */
    recordBackup: (revision: number) =>
      save({ at: Date.now(), revision, snoozedUntil: 0 }),
    snooze: () => save({ snoozedUntil: Date.now() + SNOOZE_DAYS * DAY }),
  };
}
