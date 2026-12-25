"use client";
import { RefreshCw } from "lucide-react";
import type { PlanProblem } from "@/lib/plan-updates";
import { countOf } from "@/lib/plural";
import "./plan-updates.css";

const SHOWN_CHANGES = 4;

function Problem({
  problem,
  own,
  busy,
  onTake,
  onKeep,
  onInvite,
  onRooms,
}: {
  problem: PlanProblem;
  own: boolean;
  busy: boolean;
  onTake: () => void;
  onKeep: () => void;
  onInvite: () => void;
  onRooms: () => void;
}) {
  if (problem.kind === "differs")
    return (
      <>
        <p>
          <strong>Ваш план отличается от плана организатора.</strong> Можно
          взять его версию: ваши правки в общих событиях заменятся, а события,
          которых у него нет, останутся — проверьте, нужны ли они. Если оставить
          свою, дальше будут приходить только новые изменения.
        </p>
        <div className="plan-updates-actions">
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={onTake}
          >
            Взять план организатора
          </button>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={onKeep}
          >
            Оставить мой
          </button>
        </div>
      </>
    );
  if (problem.kind === "elsewhere")
    return (
      <>
        <p>
          <strong>Друзья видят другой план.</strong> Он отличается от поездки на
          этом устройстве, поэтому изменения отсюда им не отправляются.
        </p>
        <div className="plan-updates-actions">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onInvite}
          >
            Проверить
          </button>
        </div>
      </>
    );
  return (
    <>
      <p>
        <strong>
          {own
            ? "Изменения не отправлены друзьям."
            : "Не удалось добавить изменения организатора в ваш план."}
        </strong>{" "}
        {problem.message}
      </p>
      <div className="plan-updates-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onRooms}
        >
          Открыть общий план
        </button>
      </div>
    </>
  );
}

/** Above the plan: what the organizer changed, or why the plans differ. */
export function PlanUpdates({
  changes,
  problem,
  own,
  busy,
  onSeen,
  ...actions
}: {
  changes: string[];
  problem?: PlanProblem;
  /** The open trip is shared by this account. */
  own: boolean;
  busy: boolean;
  onSeen: () => void;
  onTake: () => void;
  onKeep: () => void;
  onInvite: () => void;
  onRooms: () => void;
}) {
  if (!problem && !changes.length) return null;
  const rest = changes.slice(SHOWN_CHANGES);
  const lines = (items: string[]) => (
    <ul>
      {items.map((line, index) => (
        <li key={`${index}-${line}`}>{line}</li>
      ))}
    </ul>
  );
  return (
    <section className="plan-updates" aria-label="Обновления общего плана">
      <RefreshCw size={20} aria-hidden="true" />
      <div>
        {problem ? (
          <Problem problem={problem} own={own} busy={busy} {...actions} />
        ) : null}
        {changes.length ? (
          <>
            <p>
              <strong>Организатор изменил план</strong>
            </p>
            {lines(changes.slice(0, SHOWN_CHANGES))}
            {rest.length ? (
              <details>
                <summary>
                  Ещё{" "}
                  {countOf(rest.length, {
                    one: "изменение",
                    few: "изменения",
                    many: "изменений",
                  })}
                </summary>
                {lines(rest)}
              </details>
            ) : null}
            <div className="plan-updates-actions">
              <button
                type="button"
                className="button secondary"
                onClick={onSeen}
              >
                Понятно
              </button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
