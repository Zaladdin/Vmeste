import { validateDocument } from "./model";
import { fileFingerprint } from "./recognition-client";
import type { AccountStorage } from "./storage";

/** Types the file picker offers; `validateDocument` checks the same ones. */
export const DOCUMENT_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp";

/**
 * Keep files with an event that is already in the plan. They are not sent for
 * recognition: that could add the same event once more. A file the trip has
 * already is only linked. Throws after trying every file.
 */
export async function attachDocuments(
  storage: Pick<AccountStorage, "saveUploadedDocument">,
  tripId: string,
  eventId: string,
  files: File[],
): Promise<void> {
  const failures: string[] = [];
  for (const file of files) {
    try {
      validateDocument(file);
      await storage.saveUploadedDocument({
        id: crypto.randomUUID(),
        tripId,
        eventId,
        name: file.name,
        type: file.type,
        size: file.size,
        blob: file,
        fingerprint: await fileFingerprint(file),
        addedAt: Date.now(),
      });
    } catch (error) {
      failures.push(
        `${file.name}: ${error instanceof Error ? error.message : "не удалось сохранить файл"}`,
      );
    }
  }
  if (failures.length) throw new Error(failures.join(" · "));
}
