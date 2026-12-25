import { workerIsFresh, type WorkerStatus } from "./cloud-client";
import type { StoredDocument } from "./model";

/** After this long in the queue the person is offered to type the event in. */
const QUEUE_PATIENCE_MS = 10 * 60_000;

/**
 * "ready": a computer is recognizing now. "asleep": it is connected but off
 * or paused, so a document would wait. "missing": this account never had one.
 */
export type RecognitionReadiness = "ready" | "asleep" | "missing";

export function recognitionReadiness(
  status: WorkerStatus | null,
  now = Date.now(),
): RecognitionReadiness {
  if (!status) return "missing";
  return status.state === "available" && workerIsFresh(status, now)
    ? "ready"
    : "asleep";
}

export const READINESS_TEXT = {
  asleep:
    "Документ сохранён. Распознавание сейчас выключено: добавьте событие вручную. Или отправьте документ в очередь: «Подробнее» → «Распознать».",
  missing:
    "Документ сохранён. Распознавание к вашему аккаунту не подключено: добавьте событие вручную.",
  unknown:
    "Документ сохранён. Связаться с распознаванием не удалось: добавьте событие вручную или попробуйте позже.",
  linked:
    "Документ сохранён и прикреплён к событию. Распознавание сейчас недоступно.",
} as const;

export function waitsTooLong(
  document: StoredDocument,
  now = Date.now(),
): boolean {
  const recognition = document.recognition;
  return (
    recognition?.status === "queued" &&
    now - (recognition.startedAt ?? 0) > QUEUE_PATIENCE_MS
  );
}
