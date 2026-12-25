"use client";
import { FileUp, Plus, UserPlus, Wallet } from "lucide-react";
import { formatDate, type TripEvent } from "@/lib/model";
import { Dialog } from "./dialog";
import { FileButton } from "./file-button";
import { kindIcons } from "./timeline";
import "./add-menu.css";

const EVENTS: { kind: TripEvent["kind"]; title: string; hint: string }[] = [
  { kind: "flight", title: "Перелёт", hint: "Рейс, время и аэропорт" },
  { kind: "transport", title: "Поезд или автобус", hint: "Любой переезд" },
  { kind: "stay", title: "Жильё", hint: "Отель или квартира, заезд и выезд" },
  { kind: "activity", title: "Место", hint: "Музей, ужин, прогулка" },
];

/** The one "Add" button of the trip, always in reach above the sections. */
export function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="add-button"
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <Plus size={22} aria-hidden="true" />
      Добавить
    </button>
  );
}

/** Everything that can be added to the trip, in one list. */
export function AddMenu({
  date,
  busy,
  onFiles,
  onEvent,
  onPerson,
  onExpense,
  onClose,
}: {
  /** The day a new event is offered for. */
  date: string;
  busy: boolean;
  onFiles: (files: File[]) => void;
  onEvent: (kind: TripEvent["kind"]) => void;
  onPerson: () => void;
  onExpense: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Что добавить?" onClose={onClose}>
      <div className="add-menu">
        <FileButton className="add-menu-file" disabled={busy} onFiles={onFiles}>
          <FileUp size={24} aria-hidden="true" />
          <span>
            <strong>Загрузить билет или бронь</strong>
            <small>PDF или фото, можно несколько</small>
          </span>
        </FileButton>
        <h3>
          Заполнить самому ·{" "}
          {formatDate(date, { day: "numeric", month: "long" })}
        </h3>
        <div className="add-menu-events">
          {EVENTS.map(({ kind, title, hint }) => {
            const Icon = kindIcons[kind];
            return (
              <button key={kind} type="button" onClick={() => onEvent(kind)}>
                <Icon size={22} aria-hidden="true" />
                <span>
                  <strong>{title}</strong>
                  <small>{hint}</small>
                </span>
              </button>
            );
          })}
        </div>
        <h3>Для поездки</h3>
        <div className="add-menu-events">
          <button type="button" onClick={onPerson}>
            <UserPlus size={22} aria-hidden="true" />
            <span>
              <strong>Человек</strong>
              <small>Участник поездки</small>
            </span>
          </button>
          <button type="button" onClick={onExpense}>
            <Wallet size={22} aria-hidden="true" />
            <span>
              <strong>Расход</strong>
              <small>Кто и за что заплатил</small>
            </span>
          </button>
        </div>
      </div>
    </Dialog>
  );
}
