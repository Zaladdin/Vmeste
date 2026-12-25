"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Upload,
  FileText,
  ArrowUpRight,
  Eye,
  Trash2,
  Paperclip,
  PencilLine,
  ScanLine,
  Check,
  LoaderCircle,
  Search,
  Ticket,
  BedDouble,
} from "lucide-react";
import {
  type Trip,
  type StoredDocument,
  validateDocument,
  formatDate,
  linkedEventIds,
} from "@/lib/model";
import { useAccountStorage } from "./account-storage";
import { DOCUMENT_ACCEPT } from "@/lib/attach-documents";
import { fileFingerprint, recognizeFile } from "@/lib/recognition-client";
import { type BookingDraft, type ImportOptions } from "@/lib/recognition";
import { RecognitionReview } from "./recognition-review";
import { openDocument } from "@/lib/open-document";
import { RecognitionBudget, useRecognitionBudget } from "./recognition-budget";
import { STATIC_HOSTING } from "@/lib/deployment";
import {
  DOCUMENT_CATEGORIES,
  documentCategory,
  filterDocuments,
  type DocumentCategory,
  type DocumentFilter,
} from "@/lib/document-filter";
import { CloudAccount, useCloudAccount } from "./cloud-account";
import { CloudWorkerStatus } from "./cloud-worker-status";
import {
  CLOUD_CONFIGURED,
  enqueueCloudDocument,
  cloudFailureMessage,
  readCloudJobs,
  readWorkerStatus,
  stopCloudJob,
} from "@/lib/cloud-client";
import {
  READINESS_TEXT,
  recognitionReadiness,
  waitsTooLong,
} from "@/lib/recognition-readiness";

const MINUTE_MS = 60_000;
const INCOMING_RETRY_MS = 500;

function cloudPending(document: StoredDocument) {
  return Boolean(
    document.recognition?.cloudJobId &&
    ["queued", "processing"].includes(document.recognition.status),
  );
}
const STATUS_LABEL: Record<
  NonNullable<StoredDocument["recognition"]>["status"],
  string
> = {
  queued: "Ждёт распознавания",
  processing: "Распознаётся…",
  completed: "Распознан",
  needs_review: "Нужно уточнить",
  failed: "Не распознан",
  empty: "Событий не найдено",
};

function DocumentIcon({ category }: { category: DocumentCategory }) {
  if (category === "tickets") return <Ticket size={22} aria-hidden="true" />;
  if (category === "stays") return <BedDouble size={22} aria-hidden="true" />;
  return <FileText size={22} aria-hidden="true" />;
}

export function Documents({
  trip,
  documents,
  eventId,
  incoming,
  onIncomingTaken,
  onRefresh,
  onImported,
  onProcessing,
  onPlan,
  onAddManually,
  onShowAll,
  operation,
  queueBusy,
  queueError,
  loading = false,
}: {
  trip: Trip;
  documents: StoredDocument[];
  eventId?: string;
  /** Files picked in the "Add" menu: upload them as if picked here. */
  incoming?: File[];
  onIncomingTaken: (files: File[]) => void;
  onRefresh: () => Promise<void>;
  onImported: (trip: Trip) => void;
  onProcessing: (processing: boolean) => void;
  onPlan: (eventId?: string) => void;
  /** Type the event in by hand and link the document to it. */
  onAddManually: (document: StoredDocument) => void;
  /** Leave one event's documents for the whole list. */
  onShowAll: () => void;
  /** Shared with background queue polling: one document action at a time. */
  operation: RefObject<boolean>;
  queueBusy: boolean;
  queueError: string;
  /** The list is still being read from this device. */
  loading?: boolean;
}) {
  const {
    getDocument,
    removeDocument,
    saveUploadedDocument,
    beginRecognition,
    applyRecognition,
    failRecognition,
    queueCloudRecognition,
    updateCloudRecognition,
  } = useAccountStorage();
  const input = useRef<HTMLInputElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<DocumentFilter>({
    query: "",
    category: "all",
  });
  const event = trip.events.find((item) => item.id === eventId);
  const scoped = event
    ? documents.filter((doc) => linkedEventIds(doc).includes(event.id))
    : documents;
  const shown = filterDocuments(scoped, trip, filter);
  const [working, setWorking] = useState(false);
  const busy = working || queueBusy;
  const setBusy = setWorking;
  const [link, setLink] = useState(eventId ?? "");
  const [confirm, setConfirm] = useState<string | null>(null);
  // This event is in the plan already: its file must not add it once more.
  const [autoRecognize, setAutoRecognize] = useState(
    !eventId && (!STATIC_HOSTING || CLOUD_CONFIGURED),
  );
  const [phase, setPhase] = useState("");
  /** `manual`: the saved document this message offers to fill in by hand. */
  const [note, setNote] = useState({ text: "", manual: "" });
  const setNotice = (text: string, manual = "") => setNote({ text, manual });
  const [now, setNow] = useState(() => Date.now());
  const waiting = documents.some((doc) => doc.recognition?.status === "queued");
  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, [waiting]);
  const [review, setReview] = useState<StoredDocument | null>(null);
  const budget = useRecognitionBudget();
  const cloud = useCloudAccount();
  const cloudUserId = cloud.session?.user.id;
  const cloudEnabled = Boolean(cloudUserId);
  const recognitionAvailable = !STATIC_HOSTING || cloudEnabled;
  const [provider, setProvider] = useState<"codex" | "openai" | null>(null);
  useEffect(() => {
    if (STATIC_HOSTING || !navigator.onLine) return;
    const controller = new AbortController();
    fetch("/api/recognize", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (
          !controller.signal.aborted &&
          (data?.provider === "codex" || data?.provider === "openai")
        )
          setProvider(data.provider);
      })
      .catch(() => {
        /* Offline: documents remain usable without provider status. */
      });
    return () => controller.abort();
  }, []);
  const message = (e: unknown) =>
    e instanceof Error
      ? e.message
      : "Не удалось обработать документ. Попробуйте ещё раз.";
  /** Upload files one after another; a failed file does not stop the rest. */
  async function upload(files: File[]) {
    if (!files.length || operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const failures: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        const counter =
          files.length > 1 ? ` (${index + 1} из ${files.length})` : "";
        setPhase(`Сохраняем документ${counter}…`);
        try {
          await uploadOne(file);
        } catch (e) {
          failures.push(`${file.name}: ${message(e)}`);
        }
      }
      if (failures.length) setError(failures.join(" · "));
      if (files.length > 1 && failures.length < files.length)
        setNote((current) => ({
          text: `Загружено документов: ${files.length - failures.length} из ${files.length}.${current.manual ? " Распознавание недоступно: события можно заполнить вручную в списке ниже." : ""}`,
          manual: "",
        }));
    } finally {
      setBusy(false);
      operation.current = false;
      setPhase("");
      if (input.current) input.current.value = "";
    }
  }
  useEffect(() => {
    // Until the account is known a file would miss its private queue.
    if (!incoming || cloud.loading) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      // Another document action is running: these files wait for it.
      if (operation.current) {
        timer = setTimeout(start, INCOMING_RETRY_MS);
        return;
      }
      onIncomingTaken(incoming);
      void upload(incoming);
      // The files are chosen: show what happens to them, not the picker.
      progress.current?.scrollIntoView({ block: "center" });
    };
    start();
    return () => clearTimeout(timer);
  }, [incoming, cloud.loading]);
  async function uploadOne(file: File) {
    {
      validateDocument(file);
      const saved = await saveUploadedDocument({
        id: crypto.randomUUID(),
        tripId: trip.id,
        ...(link ? { eventId: link } : {}),
        name: file.name,
        type: file.type,
        size: file.size,
        blob: file,
        fingerprint: await fileFingerprint(file),
        addedAt: Date.now(),
      });
      await onRefresh();
      if (
        saved.duplicate &&
        ["completed", "needs_review", "empty"].includes(
          saved.document.recognition?.status ?? "",
        )
      ) {
        setNotice("Этот документ уже загружен. Повторные события не созданы.");
        if (saved.document.recognition?.status === "needs_review")
          setReview(saved.document);
      } else if (
        saved.document.recognition?.cloudJobId &&
        ["queued", "processing"].includes(saved.document.recognition.status)
      ) {
        setNotice("Этот документ уже загружен и ждёт распознавания.");
      } else if (
        autoRecognize &&
        !cloudEnabled &&
        budget.status?.remaining === 0
      ) {
        setNotice(
          "Документ сохранён. Дневной лимит распознавания исчерпан или приостановлен; распознать можно позже.",
        );
      } else if (autoRecognize && recognitionAvailable)
        await processRecognition(saved.document.id, false);
      else
        setNotice(
          saved.duplicate
            ? "Этот документ уже есть в поездке."
            : link
              ? "Файл прикреплён к событию."
              : STATIC_HOSTING
                ? "Документ сохранён на этом устройстве. Добавьте событие в план вручную."
                : "Документ сохранён. Распознать его можно позже.",
        );
    }
  }
  /** Why this account's recognition cannot take a document right now. */
  async function recognitionObstacle(userId: string) {
    try {
      const readiness = recognitionReadiness(await readWorkerStatus(userId));
      return readiness === "ready" ? null : readiness;
    } catch {
      return "unknown" as const;
    }
  }
  /** `asked`: the person chose to queue it even if the computer is off. */
  async function processRecognition(id: string, asked: boolean) {
    if (cloudUserId) {
      setPhase("Проверяем, доступно ли распознавание…");
      const obstacle = await recognitionObstacle(cloudUserId);
      if (obstacle && !(asked && obstacle === "asleep")) {
        const saved = await getDocument(id);
        // Already on an event: there is nothing left to fill in.
        if (saved && linkedEventIds(saved).length)
          setNotice(READINESS_TEXT.linked);
        else setNotice(READINESS_TEXT[obstacle], id);
        return;
      }
      setPhase("Отправляем документ в закрытую очередь…");
      const started = await beginRecognition(id);
      const jobId = crypto.randomUUID();
      await queueCloudRecognition(id, started.attemptId, jobId, cloudUserId);
      await onRefresh();
      try {
        await enqueueCloudDocument(
          started.document,
          started.attemptId,
          jobId,
          cloudUserId,
        );
        setNotice(
          obstacle
            ? "Документ в очереди. Он будет распознан, когда включат компьютер для распознавания."
            : "Документ в очереди. После обработки события появятся в плане.",
        );
      } catch {
        await updateCloudRecognition(
          id,
          started.attemptId,
          jobId,
          "queued",
          "Не отправлено на распознавание. Нажмите «Повторить отправку».",
        );
        await onRefresh();
        setError(
          "Документ сохранён, но не отправлен на распознавание. Нажмите «Повторить отправку» у документа — повторная отправка бесплатна.",
        );
      }
      return;
    }
    if (STATIC_HOSTING)
      throw new Error(
        "Автоматическое распознавание доступно в локальной версии приложения.",
      );
    if (budget.status?.remaining === 0)
      throw new Error(
        "Дневной лимит распознавания исчерпан или приостановлен. Документ сохранён.",
      );
    let attemptId: string | undefined;
    onProcessing(true);
    setPhase("Распознаём билет или бронь…");
    try {
      const started = await beginRecognition(id);
      attemptId = started.attemptId;
      await onRefresh();
      const result = await recognizeFile(started.document);
      setPhase("Добавляем события в план…");
      const applied = await applyRecognition(id, attemptId, result);
      onImported(applied.trip);
      await onRefresh();
      setNotice(applied.document.recognition?.message ?? "");
      if (applied.document.recognition?.status === "needs_review")
        setReview(applied.document);
    } catch (e) {
      if (attemptId)
        await failRecognition(id, attemptId, message(e)).catch(() => undefined);
      await onRefresh();
      throw e;
    } finally {
      await budget.refresh();
      onProcessing(false);
    }
  }
  async function resendCloud(id: string) {
    if (operation.current || !cloudUserId) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const document = await getDocument(id);
      const recognition = document?.recognition;
      if (
        !document ||
        !recognition?.cloudJobId ||
        !recognition.attemptId ||
        recognition.cloudUserId !== cloudUserId ||
        recognition.status !== "queued"
      )
        throw new Error("Задание уже изменилось. Обновите список документов.");
      await enqueueCloudDocument(
        document,
        recognition.attemptId,
        recognition.cloudJobId,
        cloudUserId,
      );
      setNotice("Отправка подтверждена. Документ ожидает распознавания.");
      await onRefresh();
    } catch {
      setError(
        "Не удалось подтвердить отправку. Проверьте вход, сеть и настройки облака; документ сохранён.",
      );
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  async function retry(id: string) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await processRecognition(id, true);
    } catch (e) {
      setError(message(e));
    } finally {
      operation.current = false;
      setBusy(false);
      setPhase("");
    }
  }
  /** Resolves to true once the job can no longer change the plan. */
  async function stopQueued(doc: StoredDocument): Promise<boolean> {
    const recognition = doc.recognition;
    if (
      operation.current ||
      !cloudUserId ||
      !recognition?.cloudJobId ||
      !recognition.attemptId
    )
      return false;
    const processing = recognition.status === "processing";
    if (
      processing &&
      !window.confirm(
        "Прервать зависшее задание? Доступно через 15 минут после начала. Результат неизвестен. Повторное распознавание потребует отдельного действия и может снова расходовать лимит.",
      )
    )
      return false;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const jobId = recognition.cloudJobId;
      // A document whose upload failed has no job on the server to stop.
      const sent =
        processing || (await readCloudJobs([jobId], cloudUserId)).length > 0;
      const job = sent
        ? await stopCloudJob(jobId, cloudUserId, processing)
        : null;
      await updateCloudRecognition(
        doc.id,
        recognition.attemptId,
        jobId,
        "failed",
        job
          ? cloudFailureMessage(job.error)
          : "Документ не был отправлен на распознавание.",
      );
      await onRefresh();
      setNotice(
        "Задание остановлено. Повторное распознавание автоматически не запускается.",
      );
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }
  /** A waiting job is cancelled first, or its event would be added twice. */
  async function addManually(doc: StoredDocument) {
    if (cloudPending(doc)) {
      if (!cloudUserId || doc.recognition?.cloudUserId !== cloudUserId) {
        setError(
          "Документ ещё ждёт распознавания. Чтобы отменить его, нужны вход и интернет.",
        );
        return;
      }
      if (!(await stopQueued(doc))) return;
    }
    onAddManually(doc);
  }
  async function confirmRecognition(
    drafts: BookingDraft[],
    options: ImportOptions,
  ) {
    if (!review?.recognition?.attemptId)
      throw new Error(
        "Результат распознавания устарел. Попробуйте распознать документ снова.",
      );
    if (operation.current)
      throw new Error("Дождитесь завершения текущего действия");
    operation.current = true;
    setBusy(true);
    onProcessing(true);
    try {
      const result = {
        events: drafts,
        warnings: review.recognition.result?.warnings ?? [],
        usage: review.recognition.result?.usage,
      };
      const applied = await applyRecognition(
        review.id,
        review.recognition.attemptId,
        result,
        options,
      );
      onImported(applied.trip);
      await onRefresh();
      if (applied.document.recognition?.status === "needs_review")
        throw new Error(applied.document.recognition.message);
      setNotice(
        applied.document.recognition?.message ?? "События добавлены в план",
      );
    } finally {
      operation.current = false;
      setBusy(false);
      onProcessing(false);
    }
  }
  async function open(id: string, mode: "view" | "download") {
    setError("");
    try {
      await openDocument(() => getDocument(id), mode);
    } catch (e) {
      setError(message(e));
    }
  }
  async function remove(id: string) {
    setBusy(true);
    try {
      await removeDocument(id);
      await onRefresh();
      setConfirm(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const manualDocument = documents.find((doc) => doc.id === note.manual);
  /** The offer is over once the document got its event. */
  const noteDone = !!manualDocument && !!linkedEventIds(manualDocument).length;
  return (
    <section className="documents-section">
      <div className="section-heading">
        <div>
          <h2>{event ? "Документы события" : "Документы поездки"}</h2>
          <p className="muted">
            {event?.title ?? "Билеты и бронирования всегда рядом с планом."}
          </p>
        </div>
        {event ? (
          <button className="button secondary" onClick={onShowAll}>
            Все документы
          </button>
        ) : null}
      </div>
      <div
        className="upload-area"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) void upload([...e.dataTransfer.files]);
        }}
      >
        <span className="upload-icon">
          <Upload size={26} strokeWidth={1.5} />
        </span>
        <h3>Добавьте билет или бронь отеля</h3>
        <p>PDF, JPG, PNG или WebP · до 20 МБ · можно несколько файлов</p>
        {recognitionAvailable ? (
          <label className="recognition-check">
            <input
              type="checkbox"
              checked={autoRecognize}
              onChange={(e) => setAutoRecognize(e.target.checked)}
              disabled={busy}
            />
            <span>Автоматически добавлять события в план</span>
          </label>
        ) : null}
        <label className="document-association">
          Связать с событием
          <select
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={busy || !!event}
          >
            <option value="">Вся поездка</option>
            {trip.events.map((e) => (
              <option key={e.id} value={e.id}>
                {formatDate(e.date)} · {e.title}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button primary"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          <PlusIcon />
          {busy ? phase || "Сохраняем…" : "Выбрать файлы"}
        </button>
        <input
          ref={input}
          type="file"
          accept={DOCUMENT_ACCEPT}
          multiple
          hidden
          onChange={(e) => void upload([...(e.target.files ?? [])])}
        />
        <small>
          {cloudEnabled
            ? "Для распознавания копия файла отправляется в закрытое хранилище вашего аккаунта. Сам файл и план остаются на этом устройстве."
            : STATIC_HOSTING
              ? "Файл сохраняется только в этом браузере. Синхронизации с другими устройствами пока нет."
              : provider === "codex"
                ? "Файл сохранится в этом браузере. Для распознавания нужен интернет; оно расходует дневной лимит попыток."
                : provider === "openai"
                  ? "Файл сохранится в этом браузере. Для распознавания документ отправляется AI-сервису через интернет."
                  : "Файл сохранится в этом браузере. Для распознавания документ передаётся выбранному AI-сервису; нужен интернет."}
        </small>
      </div>
      <span ref={progress} />
      {busy && phase ? (
        <p className="recognition-progress" role="status">
          <LoaderCircle size={17} />
          {phase}
        </p>
      ) : null}
      {incoming && !(busy && phase) ? (
        <p className="recognition-progress" role="status">
          <LoaderCircle size={17} />
          Файлы загрузятся, когда закончится текущее действие.
        </p>
      ) : null}
      {note.text && !noteDone ? (
        <div className="recognition-notice" role="status">
          <Check size={18} />
          <span>{note.text}</span>
          {manualDocument ? (
            <button
              className="text-button"
              onClick={() => void addManually(manualDocument)}
            >
              Заполнить вручную
            </button>
          ) : (
            <button className="text-button" onClick={() => onPlan()}>
              Открыть план
            </button>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {queueError && !error ? (
        <p role="status" className="muted">
          {queueError}
        </p>
      ) : null}
      <details className="recognition-settings">
        <summary>Как работает распознавание</summary>
        <CloudAccount account={cloud} disabled={busy} />
        {cloudUserId ? (
          <CloudWorkerStatus key={cloudUserId} userId={cloudUserId} />
        ) : null}
        {STATIC_HOSTING ? (
          <p className="recognition-notice">
            План и документы хранятся в браузере этого устройства. Добавляйте
            события вручную
            {cloudEnabled
              ? " или отправляйте документы на распознавание."
              : ". Для облачного распознавания войдите в аккаунт после подключения облака."}
          </p>
        ) : !cloudEnabled ? (
          <RecognitionBudget budget={budget} disabled={busy} />
        ) : null}
      </details>
      {scoped.length > 1 ? (
        <div className="documents-filter">
          <label className="documents-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              aria-label="Поиск документов"
              placeholder="Поиск по названию или событию"
              value={filter.query}
              onChange={(event) =>
                setFilter({ ...filter, query: event.target.value })
              }
            />
          </label>
          <div
            className="documents-categories"
            role="group"
            aria-label="Тип документов"
          >
            {DOCUMENT_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={filter.category === category.id}
                onClick={() => setFilter({ ...filter, category: category.id })}
              >
                {category.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="documents-list">
        {scoped.length && !shown.length ? (
          <p className="empty-note">Ничего не нашлось.</p>
        ) : null}
        {scoped.length ? (
          shown.map((doc) => (
            <article className="document-row" key={doc.id}>
              <span className="event-icon">
                <DocumentIcon category={documentCategory(doc, trip)} />
              </span>
              <div className="document-info">
                <strong>{doc.name}</strong>
                <p className="muted">
                  {linkedEventIds(doc)
                    .map(
                      (id) =>
                        trip.events.find((event) => event.id === id)?.title,
                    )
                    .filter(Boolean)
                    .join(" · ") || "Не привязан к событию"}{" "}
                  ·{" "}
                  {doc.size < 1024 * 1024
                    ? `${Math.max(1, Math.round(doc.size / 1024))} КБ`
                    : `${(doc.size / 1024 / 1024).toFixed(1)} МБ`}
                </p>
                {doc.recognition &&
                !(
                  doc.recognition.status === "failed" &&
                  linkedEventIds(doc).length
                ) ? (
                  <p
                    className={`recognition-status recognition-${doc.recognition.status}`}
                  >
                    {STATUS_LABEL[doc.recognition.status]}
                  </p>
                ) : null}
              </div>
              {doc.recognition?.status === "needs_review" &&
              doc.recognition.result ? (
                <button
                  className="button secondary document-primary"
                  onClick={() => setReview(doc)}
                  disabled={busy}
                >
                  <ScanLine size={15} />
                  Уточнить
                </button>
              ) : doc.recognition?.status === "completed" ? (
                <button
                  className="button secondary document-primary"
                  onClick={() => onPlan(linkedEventIds(doc)[0])}
                >
                  <Check size={15} />В плане
                </button>
              ) : !linkedEventIds(doc).length &&
                (!cloudPending(doc) || waitsTooLong(doc, now)) &&
                (cloudPending(doc) ||
                  doc.recognition?.status !== "processing") ? (
                <button
                  className="button secondary document-primary"
                  onClick={() => void addManually(doc)}
                  disabled={busy}
                >
                  <PencilLine size={15} />
                  Заполнить вручную
                </button>
              ) : null}
              <button
                className="button secondary"
                onClick={() => void open(doc.id, "view")}
                aria-label={`Открыть ${doc.name}`}
              >
                <Eye size={15} />
                Открыть
              </button>
              <details className="document-more">
                <summary>Подробнее</summary>
                {doc.recognition &&
                doc.recognition.message !==
                  STATUS_LABEL[doc.recognition.status] ? (
                  <p className="document-meta">{doc.recognition.message}</p>
                ) : null}
                {doc.recognition?.result?.usage ? (
                  <p className="document-meta">
                    Расход распознавания:{" "}
                    {(
                      doc.recognition.result.usage.inputTokens +
                      doc.recognition.result.usage.outputTokens
                    ).toLocaleString("ru-RU")}{" "}
                    токенов
                    {" · вход: "}
                    {doc.recognition.result.usage.inputTokens.toLocaleString(
                      "ru-RU",
                    )}
                    {" · выход: "}
                    {doc.recognition.result.usage.outputTokens.toLocaleString(
                      "ru-RU",
                    )}
                    {doc.recognition.result.usage.cachedInputTokens !==
                    undefined
                      ? ` · из входных в кэше: ${doc.recognition.result.usage.cachedInputTokens.toLocaleString("ru-RU")}`
                      : ""}
                  </p>
                ) : null}
                <div className="document-recognition-actions">
                  {cloudPending(doc) &&
                  doc.recognition?.cloudUserId === cloudUserId ? (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => void stopQueued(doc)}
                    >
                      {doc.recognition?.status === "queued"
                        ? "Отменить распознавание"
                        : "Сбросить распознавание"}
                    </button>
                  ) : null}
                  {doc.recognition?.status === "queued" &&
                  doc.recognition.cloudUserId === cloudUserId ? (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => void resendCloud(doc.id)}
                    >
                      Повторить отправку
                    </button>
                  ) : null}
                  {recognitionAvailable &&
                  !cloudPending(doc) &&
                  doc.recognition?.status !== "completed" &&
                  doc.recognition?.status !== "needs_review" ? (
                    <button
                      className="button secondary"
                      onClick={() => void retry(doc.id)}
                      disabled={
                        busy ||
                        (!cloudEnabled && budget.status?.remaining === 0)
                      }
                    >
                      <ScanLine size={15} />
                      {doc.recognition?.status === "processing"
                        ? "Повторить"
                        : "Распознать"}
                    </button>
                  ) : null}
                </div>
                <div className="document-file-actions">
                  <button
                    className="button secondary"
                    onClick={() => void open(doc.id, "download")}
                    aria-label={`Скачать ${doc.name}`}
                  >
                    Скачать
                    <ArrowUpRight size={15} />
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => setConfirm(doc.id)}
                    aria-label={`Удалить ${doc.name}`}
                    disabled={busy || cloudPending(doc)}
                    title={
                      cloudPending(doc)
                        ? "Дождитесь завершения задания в очереди."
                        : undefined
                    }
                  >
                    <Trash2 size={15} />
                    Удалить
                  </button>
                  {confirm === doc.id ? (
                    <div className="confirm-inline">
                      <p>Удалить файл «{doc.name}» с этого устройства?</p>
                      <button
                        className="button danger"
                        onClick={() => void remove(doc.id)}
                        disabled={busy}
                      >
                        Удалить файл
                      </button>
                      <button
                        className="button secondary"
                        onClick={() => setConfirm(null)}
                        disabled={busy}
                      >
                        Отмена
                      </button>
                    </div>
                  ) : null}
                </div>
              </details>
            </article>
          ))
        ) : (
          <p className="empty-note" role={loading ? "status" : undefined}>
            <Paperclip size={16} />
            {loading
              ? "Загружаем документы…"
              : event
                ? "К этому событию файлов пока нет. Добавьте первый выше."
                : "Документов пока нет. Добавьте первый файл выше."}
          </p>
        )}
      </div>
      {review?.recognition?.result ? (
        <RecognitionReview
          key={review.id}
          result={review.recognition.result}
          message={review.recognition.message}
          onApply={confirmRecognition}
          onClose={() => setReview(null)}
        />
      ) : null}
    </section>
  );
}
function PlusIcon() {
  return <Upload size={17} />;
}
