"use client";
import { useState } from "react";
import { UserRound } from "lucide-react";
import type { Trip } from "@/lib/model";
import { Dialog } from "./dialog";

/**
 * "Only mine" toggle for the plan, tickets and stays. If it is not yet known
 * who "me" is in this trip, the first tap asks for it.
 */
export function MineFilter({
  trip,
  memberId,
  active,
  onToggle,
  onPick,
}: {
  trip: Trip;
  memberId?: string;
  active: boolean;
  onToggle: (active: boolean) => void;
  onPick: (memberId: string) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const me = trip.members.find((member) => member.id === memberId);
  if (trip.members.length < 2 && !active) return null;

  return (
    <div className="mine-filter">
      <button
        type="button"
        className={`mine-chip${active ? " active" : ""}`}
        aria-pressed={active}
        onClick={() => (me ? onToggle(!active) : setChoosing(true))}
      >
        <UserRound size={15} aria-hidden="true" />
        Только мои
      </button>
      {me ? (
        <button
          type="button"
          className="mine-who"
          onClick={() => setChoosing(true)}
          aria-label={`Вы в этой поездке: ${me.name}. Изменить`}
        >
          Вы: {me.name}
        </button>
      ) : null}
      {choosing ? (
        <Dialog
          title="Кто вы в этой поездке?"
          onClose={() => setChoosing(false)}
        >
          <p className="muted">
            Покажем только события, где вы среди участников, и общие события без
            отмеченных людей. Выбор хранится на этом устройстве.
          </p>
          <div className="atlas-menu-list">
            {trip.members.map((member) => (
              <button
                key={member.id}
                type="button"
                aria-current={member.id === memberId ? "true" : undefined}
                onClick={() => {
                  onPick(member.id);
                  setChoosing(false);
                }}
              >
                <UserRound size={20} aria-hidden="true" />
                {member.name}
                {member.id === memberId ? (
                  <span className="atlas-menu-count">это вы</span>
                ) : null}
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
