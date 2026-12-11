"use client";
import {
  CalendarPlus,
  CircleHelp,
  Building2,
  Contact,
  UsersRound,
  Download,
  FileText,
  Laptop,
  Luggage,
  Map as MapIcon,
  MapPin,
  Plus,
  Settings,
  Trash2,
  Upload,
  Users,
  Wallet,
} from "lucide-react";
import type { Trip } from "@/lib/model";
import type { AtlasTab } from "./atlas-chrome";
import { CloudAccount, useCloudAccount } from "./cloud-account";
import { Dialog } from "./dialog";
import { ThemeSwitch } from "./theme-switch";

/** The "More" menu: trip sections, files, settings and deletion. */
export function MoreMenu({
  trip,
  documentsCount,
  onlyMine,
  busy,
  offlineReady,
  backupText,
  backupNeeded,
  syncText,
  onClose,
  onNavigate,
  onAddEvent,
  onTripSettings,
  onNewTrip,
  onRooms,
  onPeople,
  onCities,
  onGroup,
  onExportPlan,
  onExportCalendar,
  onBackup,
  onImportPlan,
  onRestoreBackup,
  onAbout,
  onDeleteTrip,
}: {
  trip?: Trip;
  /** Null while the list is still loading. */
  documentsCount: number | null;
  onlyMine: boolean;
  busy: boolean;
  offlineReady: boolean;
  /** Status of the trip's last full backup, if there is anything to back up. */
  backupText?: string;
  backupNeeded?: boolean;
  /** Sync status between this account's devices, if sync is active. */
  syncText?: string;
  onClose: () => void;
  onNavigate: (tab: AtlasTab) => void;
  onAddEvent: () => void;
  onTripSettings: () => void;
  onNewTrip: () => void;
  onRooms: () => void;
  onPeople: () => void;
  onCities: () => void;
  onGroup: () => void;
  onExportPlan: () => void;
  onExportCalendar: () => void;
  onBackup: () => void;
  onImportPlan: () => void;
  onRestoreBackup: () => void;
  onAbout: () => void;
  onDeleteTrip: () => void;
}) {
  return (
    <Dialog title={trip?.title ?? "Ваши поездки"} onClose={onClose}>
      <div className="atlas-menu-list">
        {trip ? (
          <>
            <button onClick={() => onNavigate("map")}>
              <MapIcon size={20} />
              Карта
            </button>
            <button onClick={() => onNavigate("documents")}>
              <FileText size={20} />
              Документы
              <span className="atlas-menu-count">{documentsCount ?? "…"}</span>
            </button>
            <button onClick={() => onNavigate("places")}>
              <MapPin size={20} />
              Места и адреса
            </button>
            <button onClick={() => onNavigate("expenses")}>
              <Wallet size={20} />
              Расходы
              {trip.expenses?.length ? (
                <span className="atlas-menu-count">{trip.expenses.length}</span>
              ) : null}
            </button>
            <button onClick={onAddEvent}>
              <Plus size={20} />
              Добавить событие
            </button>
            <button onClick={onTripSettings}>
              <Settings size={20} />
              Настройки поездки
            </button>
          </>
        ) : null}
        <button onClick={onPeople}>
          <Contact size={20} />
          Все участники
        </button>
        <button onClick={onCities}>
          <Building2 size={20} />
          Города
        </button>
        <button onClick={onGroup}>
          <UsersRound size={20} />
          Обзор группы
        </button>
        <button onClick={onRooms}>
          <Users size={20} />
          Комнаты и приглашения
        </button>
        <button onClick={onNewTrip}>
          <Luggage size={20} />
          Новая поездка
        </button>
        {trip ? (
          <>
            <button onClick={onExportPlan}>
              <Download size={20} />
              Экспорт плана без файлов
            </button>
            <button onClick={onExportCalendar}>
              <CalendarPlus size={20} />
              {onlyMine ? "Мои события в календарь" : "Добавить в календарь"}
            </button>
            <button
              disabled={busy}
              onClick={onBackup}
              className={backupNeeded ? "needs-attention" : undefined}
            >
              <Download size={20} />
              Резервная копия с документами
              {backupNeeded ? (
                <span className="atlas-menu-count">пора</span>
              ) : null}
            </button>
          </>
        ) : null}
        <button onClick={onImportPlan}>
          <Upload size={20} />
          Импорт плана JSON
        </button>
        <button disabled={busy} onClick={onRestoreBackup}>
          <Upload size={20} />
          Восстановить копию с документами
        </button>
        <button onClick={onAbout}>
          <CircleHelp size={20} />
          Как это работает
        </button>
        {trip ? (
          <button className="danger-text" onClick={onDeleteTrip}>
            <Trash2 size={20} />
            Удалить поездку
          </button>
        ) : null}
      </div>
      <p className="atlas-storage-note">
        <Laptop size={16} />
        {syncText
          ? `${syncText} Оригиналы документов хранятся в этом браузере. `
          : "План и оригиналы документов хранятся в этом браузере. "}
        {backupText ? `${backupText} ` : ""}
        {offlineReady
          ? "Оболочка приложения сохранена. Для проверки входа и карты нужен интернет."
          : "Сохраните резервную копию перед сменой устройства."}
      </p>
    </Dialog>
  );
}

/** Account, theme, rooms and help. */
export function AccountMenu({
  account,
  busy,
  onClose,
  onRooms,
  onAbout,
}: {
  account: ReturnType<typeof useCloudAccount>;
  busy: boolean;
  onClose: () => void;
  onRooms: () => void;
  onAbout: () => void;
}) {
  return (
    <Dialog title="Ваш аккаунт" onClose={onClose}>
      <CloudAccount account={account} disabled={busy} compact />
      <ThemeSwitch />
      <div className="atlas-menu-list">
        <button onClick={onRooms}>
          <Users size={20} />
          Комнаты и приглашения
        </button>
        <button onClick={onAbout}>
          <CircleHelp size={20} />
          Как это работает
        </button>
      </div>
    </Dialog>
  );
}

export function DeleteTripDialog({
  trip,
  busy,
  onClose,
  onConfirm,
}: {
  trip: Trip;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog title="Удалить поездку?" onClose={onClose}>
      <p className="muted">
        «{trip.title}», все события и прикреплённые файлы будут удалены из этого
        браузера. Это действие нельзя отменить.
      </p>
      <div className="form-actions">
        <button className="button secondary" onClick={onClose} disabled={busy}>
          Оставить
        </button>
        <button className="button danger" onClick={onConfirm} disabled={busy}>
          {busy ? "Удаляем…" : "Удалить поездку"}
        </button>
      </div>
    </Dialog>
  );
}

export function AboutDialog({
  offlineReady,
  onClose,
}: {
  offlineReady: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog title="Ваш план под рукой" onClose={onClose}>
      <div className="about-copy">
        <p>
          Это первая локальная версия Вместе. Создавайте поездки, добавляйте
          события, адреса и файлы билетов.
        </p>
        <p>
          Данные хранятся только в этом браузере. Очистка данных сайта удалит
          их. Сохраните резервную копию с документами через меню поездки.
          Обычный JSON-экспорт содержит только план. Копия содержит личные
          документы: храните её в надёжном месте.
        </p>
        <p>
          Участников можно пригласить в комнату с общим планом. Поездки, события
          и расходы синхронизируются между вашими устройствами, когда в Supabase
          включена синхронизация; файлы документов пока остаются в браузере, где
          их загрузили. Билеты и бронь отеля распознаются при загрузке. Основной
          способ — через локальный Codex CLI с твоим аккаунтом и его лимитами.
          Для этого нужен интернет; результат сохраняется здесь.
        </p>
        <p>
          {offlineReady
            ? "Оболочка приложения сохранена на этом устройстве. Для новой проверки входа и загрузки карты нужен интернет."
            : "Для первого открытия нужен интернет или доступ к локальному серверу. В режиме разработки офлайн-запуск не включён."}
        </p>
      </div>
      <button className="button primary" onClick={onClose}>
        Понятно
      </button>
    </Dialog>
  );
}

/** First screen without trips, or when local storage cannot be opened. */
export function EmptyTrips({
  failed,
  busy,
  onCreate,
  onImportPlan,
  onRestoreBackup,
}: {
  failed: boolean;
  busy: boolean;
  onCreate: () => void;
  onImportPlan: () => void;
  onRestoreBackup: () => void;
}) {
  return (
    <div className="empty-trips">
      <span className="event-icon">
        <MapPin size={35} />
      </span>
      <h1>
        {failed ? "Не удалось открыть поездки" : "Ваша следующая история"}
      </h1>
      <p>
        {failed
          ? "Разрешите сайту хранить данные в браузере и попробуйте перезагрузить страницу."
          : "Создайте поездку, добавьте билеты и соберите всё, что пригодится в пути."}
      </p>
      <button className="button primary" onClick={onCreate}>
        <Plus size={19} />
        Создать поездку
      </button>
      <button className="text-button" onClick={onImportPlan}>
        <Upload size={16} />
        Импортировать сохранённый план
      </button>
      <button className="text-button" disabled={busy} onClick={onRestoreBackup}>
        <Upload size={16} />
        Восстановить копию с документами
      </button>
    </div>
  );
}
