"use client";
import {
  CalendarPlus,
  CircleHelp,
  Building2,
  Contact,
  UsersRound,
  Download,
  FileText,
  FolderOpen,
  Laptop,
  Luggage,
  Map as MapIcon,
  MapPin,
  MapPinned,
  Plus,
  Settings,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import type { Trip } from "@/lib/model";
import { TRASH_DAYS } from "@/lib/trip-trash";
import type { AtlasTab } from "./atlas-chrome";
import { CloudAccount, useCloudAccount } from "./cloud-account";
import { Dialog } from "./dialog";
import { ThemeSwitch } from "./theme-switch";

/** The "More" menu: this trip, copies and data, and all trips. */
export function MoreMenu({
  trip,
  documentsCount,
  expensesCount,
  sharingPlace,
  onlyMine,
  busy,
  offlineReady,
  backupText,
  backupNeeded,
  syncText,
  onClose,
  onNavigate,
  onAdd,
  onTripSettings,
  onNewTrip,
  onInvite,
  onRooms,
  onPeople,
  onCities,
  onGroup,
  onSaveCopy,
  onExportCalendar,
  onOpenCopy,
  onTrash,
  onAbout,
}: {
  trip?: Trip;
  /** Null while the list is still loading. */
  documentsCount: number | null;
  /** The person's own and shared ones. */
  expensesCount: number;
  /** Friends see where this person is. */
  sharingPlace: boolean;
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
  onAdd: () => void;
  onTripSettings: () => void;
  onNewTrip: () => void;
  onInvite: () => void;
  onRooms: () => void;
  onPeople: () => void;
  onCities: () => void;
  onGroup: () => void;
  onSaveCopy: () => void;
  onExportCalendar: () => void;
  onOpenCopy: () => void;
  onTrash: () => void;
  onAbout: () => void;
}) {
  return (
    <Dialog title={trip?.title ?? "Ваши поездки"} onClose={onClose}>
      <div className="atlas-menu-list">
        {trip ? (
          <>
            <p className="atlas-menu-group">Поездка</p>
            <button onClick={onAdd}>
              <Plus size={20} />
              Добавить билет, жильё, место…
            </button>
            <button onClick={onInvite}>
              <UserPlus size={20} />
              Пригласить друзей
            </button>
            <button onClick={() => onNavigate("map")}>
              <MapIcon size={20} />
              Карта
            </button>
            <button onClick={() => onNavigate("where")}>
              <MapPinned size={20} />
              Кто где
              {sharingPlace ? (
                <span className="atlas-menu-count">вас видно</span>
              ) : null}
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
              Финансы
              {expensesCount ? (
                <span className="atlas-menu-count">{expensesCount}</span>
              ) : null}
            </button>
            <button onClick={onTripSettings}>
              <Settings size={20} />
              Настройки поездки
            </button>
          </>
        ) : null}
        <details className="atlas-menu-more" open={!trip}>
          <summary className="atlas-menu-group">
            Копии и данные
            {backupNeeded ? (
              <span className="atlas-menu-count">пора сохранить</span>
            ) : null}
          </summary>
          {trip ? (
            <>
              <button
                disabled={busy}
                onClick={onSaveCopy}
                className={backupNeeded ? "needs-attention" : undefined}
              >
                <Download size={20} />
                Сохранить копию
                {backupNeeded ? (
                  <span className="atlas-menu-count">пора</span>
                ) : null}
              </button>
              <button onClick={onExportCalendar}>
                <CalendarPlus size={20} />
                {onlyMine ? "Мои события в календарь" : "Добавить в календарь"}
              </button>
            </>
          ) : null}
          <button disabled={busy} onClick={onOpenCopy}>
            <Upload size={20} />
            Открыть копию
          </button>
          <button onClick={onAbout}>
            <CircleHelp size={20} />
            Где хранятся мои данные
          </button>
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
        </details>
        <details className="atlas-menu-more" open={!trip}>
          <summary className="atlas-menu-group">Все поездки</summary>
          <button onClick={onNewTrip}>
            <Luggage size={20} />
            Новая поездка
          </button>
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
          <button onClick={onTrash}>
            <Trash2 size={20} />
            Недавно удалённые
          </button>
        </details>
      </div>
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
          Где хранятся мои данные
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
        «{trip.title}» удалится на всех ваших устройствах вместе с событиями и
        файлами. Вернуть её можно {TRASH_DAYS} дней: «Ещё» → «Недавно
        удалённые».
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

/** Choose what goes into a saved copy of the trip. */
export function SaveCopyDialog({
  busy,
  onClose,
  onFullCopy,
  onPlanOnly,
}: {
  busy: boolean;
  onClose: () => void;
  onFullCopy: () => void;
  onPlanOnly: () => void;
}) {
  return (
    <Dialog title="Сохранить копию поездки" onClose={onClose}>
      <div className="atlas-menu-list copy-choices">
        <button disabled={busy} onClick={onFullCopy}>
          <Download size={20} />
          <span>
            <strong>Поездка и документы</strong>
            <small>
              План, участники, расходы и оригиналы файлов. Подходит для переноса
              на другое устройство. В копии личные документы — храните её в
              надёжном месте.
            </small>
          </span>
        </button>
        <button disabled={busy} onClick={onPlanOnly}>
          <FileText size={20} />
          <span>
            <strong>Только план</strong>
            <small>
              События, участники и расходы без файлов. Маленький файл, чтобы
              поделиться планом.
            </small>
          </span>
        </button>
      </div>
      <p className="muted">
        Открыть копию можно здесь же: «Ещё» → «Открыть копию». Она добавится
        отдельной поездкой и ничего не перезапишет.
      </p>
    </Dialog>
  );
}

export function AboutDialog({
  offlineReady,
  syncText,
  onClose,
}: {
  offlineReady: boolean;
  /** Sync status between this account's devices, if sync is active. */
  syncText?: string;
  onClose: () => void;
}) {
  return (
    <Dialog title="Где хранятся ваши данные" onClose={onClose}>
      <dl className="about-copy data-facts">
        <dt>На этом устройстве</dt>
        <dd>
          Поездки, события, участники, расходы и оригиналы документов хранятся в
          этом браузере. Если очистить данные сайта или открыть приложение в
          другом браузере, их здесь не будет — сохраните копию.
        </dd>
        <dt>Между устройствами</dt>
        <dd>
          {syncText ??
            "Синхронизация выключена: на другом устройстве этих поездок не будет."}{" "}
          Файлы документов не синхронизируются — они остаются в браузере, где их
          загрузили.
        </dd>
        <dt>Общие поездки</dt>
        <dd>
          Когда вы приглашаете друзей, план поездки с ценами и общие расходы
          хранятся на сервере, и их видят все участники. Расходы с пометкой
          «Только у вас» другим участникам не показываются.
        </dd>
        <dt>Ваше местоположение</dt>
        <dd>
          Его видят участники поездки, только если вы сами включили показ в
          «Ещё» → «Кто где», и не дольше суток. На сервере хранится одно
          последнее место без истории. Оно удаляется, когда вы выключаете показ
          или выходите из аккаунта, а без интернета — когда появится связь или
          закончится срок. Карту загружает OpenStreetMap: сервису виден
          показанный участок карты, но не имена.
        </dd>
        <dt>Распознавание билетов</dt>
        <dd>
          Если оно включено, копия загруженного файла отправляется на
          распознавание через интернет, а найденные события добавляются в план.
          Распознавание может ошибаться — проверяйте даты и время.
        </dd>
        <dt>Копия</dt>
        <dd>
          «Ещё» → «Сохранить копию». Полная копия содержит поездку и оригиналы
          документов, план — только события, участников и расходы.
        </dd>
        <dt>Удалённые поездки</dt>
        <dd>
          Хранятся на этом устройстве вместе с файлами {TRASH_DAYS} дней: «Ещё»
          → «Недавно удалённые».
        </dd>
        <dt>Без интернета</dt>
        <dd>
          {offlineReady
            ? "Приложение сохранено на этом устройстве. Для входа и карты нужен интернет."
            : "Для первого открытия нужен интернет."}
        </dd>
      </dl>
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
  onJoin,
  onOpenCopy,
  onTrash,
}: {
  failed: boolean;
  busy: boolean;
  onCreate: () => void;
  /** Paste an invite link by hand. */
  onJoin: () => void;
  onOpenCopy: () => void;
  onTrash: () => void;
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
      {failed ? null : (
        <button className="button secondary" onClick={onJoin}>
          <UserPlus size={18} />У меня есть приглашение
        </button>
      )}
      <button className="text-button" disabled={busy} onClick={onOpenCopy}>
        <FolderOpen size={16} />
        Открыть сохранённую копию
      </button>
      <button className="text-button" disabled={busy} onClick={onTrash}>
        <Trash2 size={16} />
        Недавно удалённые
      </button>
    </div>
  );
}
