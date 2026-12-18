"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { StoredDocument, Trip } from "@/lib/model";
import { recognitionResponseSchema } from "@/lib/recognition";
import { cloudFailureMessage, readCloudJobs } from "@/lib/cloud-client";
import type { AccountStorage } from "@/lib/storage";

const POLL_INTERVAL_MS = 5000;
const BATCH_SIZE = 100;
const PENDING = ["queued", "processing"];

export interface CloudRecognitionCallbacks {
  onRefresh: () => Promise<void>;
  onImported: (trip: Trip) => void;
  onProcessing: (processing: boolean) => void;
  /** A finished job changed the plan or needs attention. */
  onNotice: (message: string, needsReview: boolean) => void;
}

function pendingFor(documents: StoredDocument[], userId: string | undefined) {
  return documents.filter(
    (doc) =>
      doc.recognition?.cloudJobId &&
      doc.recognition.cloudUserId === userId &&
      PENDING.includes(doc.recognition.status),
  );
}

/**
 * Poll the private recognition queue for the open trip while the workspace is
 * mounted, so results reach the plan from any tab of the app, not only from
 * the documents screen. `operation` is shared with manual document actions.
 */
export function useCloudRecognition({
  documents,
  userId,
  storage,
  operation,
  saving,
  callbacks,
}: {
  documents: StoredDocument[];
  userId: string | undefined;
  storage: Pick<
    AccountStorage,
    "getDocument" | "applyRecognition" | "updateCloudRecognition"
  >;
  operation: RefObject<boolean>;
  /** A manual trip save or deletion is running; results wait for it. */
  saving: RefObject<boolean>;
  callbacks: CloudRecognitionCallbacks;
}): { applying: boolean; queueError: string } {
  const [applying, setApplying] = useState(false);
  const [queueError, setQueueError] = useState("");
  const latest = useRef({ documents, storage, callbacks });
  useEffect(() => {
    latest.current = { documents, storage, callbacks };
  });
  const pendingKey = pendingFor(documents, userId)
    .map(
      (doc) =>
        `${doc.id}:${doc.recognition?.cloudJobId}:${doc.recognition?.status}`,
    )
    .join("|");

  useEffect(() => {
    if (!userId || !pendingKey) return;
    let active = true,
      polling = false;

    async function settle(job: Awaited<ReturnType<typeof readCloudJobs>>[0]) {
      const { storage: repo, callbacks: on } = latest.current;
      const doc = await repo.getDocument(job.document_id);
      if (!active) return;
      const recognition = doc?.recognition;
      if (
        !doc ||
        !recognition ||
        recognition.cloudUserId !== userId ||
        recognition.cloudJobId !== job.id ||
        recognition.attemptId !== job.attempt_id ||
        doc.tripId !== job.trip_id ||
        !PENDING.includes(recognition.status)
      )
        return;
      if (job.status === "completed") {
        operation.current = true;
        setApplying(true);
        on.onProcessing(true);
        try {
          const parsed = recognitionResponseSchema.safeParse(job.result);
          if (!parsed.success) {
            await repo.updateCloudRecognition(
              doc.id,
              job.attempt_id,
              job.id,
              "failed",
              "Не удалось проверить результат. Документ сохранён; повторите распознавание.",
            );
          } else {
            const applied = await repo.applyRecognition(
              doc.id,
              job.attempt_id,
              parsed.data,
              {},
              { jobId: job.id, userId: userId! },
            );
            // The stored revision changed: always hand it to the workspace,
            // even if polling restarted meanwhile, or the next save conflicts.
            on.onImported(applied.trip);
            if (active) {
              on.onNotice(
                applied.document.recognition?.message ?? "",
                applied.document.recognition?.status === "needs_review",
              );
            }
          }
          await on.onRefresh();
        } finally {
          operation.current = false;
          setApplying(false);
          on.onProcessing(false);
        }
      } else if (job.status === "failed") {
        await repo.updateCloudRecognition(
          doc.id,
          job.attempt_id,
          job.id,
          "failed",
          cloudFailureMessage(job.error),
        );
        if (active) await on.onRefresh();
      } else if (recognition.status !== job.status) {
        await repo.updateCloudRecognition(
          doc.id,
          job.attempt_id,
          job.id,
          job.status,
        );
        if (active) await on.onRefresh();
      }
    }

    async function poll() {
      if (polling || !navigator.onLine) return;
      polling = true;
      try {
        const pending = pendingFor(latest.current.documents, userId);
        for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
          const batch = pending.slice(offset, offset + BATCH_SIZE);
          const jobs = await readCloudJobs(
            batch.map((doc) => doc.recognition!.cloudJobId!),
            userId!,
          );
          if (!active) return;
          setQueueError("");
          for (const job of jobs) {
            if (!active || operation.current || saving.current) break;
            await settle(job);
          }
        }
      } catch {
        if (active)
          setQueueError(
            "Не удалось проверить распознавание. Документ сохранён; проверим снова при подключении.",
          );
      } finally {
        polling = false;
      }
    }

    void poll();
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
    const online = () => void poll();
    window.addEventListener("online", online);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [userId, pendingKey, operation, saving]);

  return { applying, queueError };
}
