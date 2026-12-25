import type { Trip } from "./model";
import { followPlan, mergePlan, presumedBase } from "./plan-merge";
import { samePlan, type TripRoom } from "./room-client";
import { copyTripId } from "./shared-plan";
import type { AccountStorage } from "./storage";

type CopyStorage = Pick<
  AccountStorage,
  | "loadTrips"
  | "getRoomCopy"
  | "setRoomCopy"
  | "getSeenPlan"
  | "setSeenPlan"
  | "setSelfChoice"
>;

function savedMessage(
  saved: Trip,
  room: TripRoom,
  before: Trip | undefined,
  known: Trip | undefined,
): string {
  if (!before)
    return `План «${saved.title}» сохранён в ваши поездки: он доступен на карте и без интернета.`;
  if (known && samePlan(known, room.trip))
    return samePlan({ ...saved, id: room.trip.id }, room.trip)
      ? `Ваш план «${saved.title}» совпадает с планом организатора.`
      : `Новых изменений нет, ваши правки в «${saved.title}» сохранены. Чтобы взять план организатора целиком, удалите свою копию поездки и сохраните план снова.`;
  const shared = new Set(room.trip.events.map((event) => event.id));
  const extra = known
    ? []
    : saved.events.filter((event) => !shared.has(event.id));
  return [
    `Ваша копия «${saved.title}» обновлена по общему плану.`,
    ...(extra.length
      ? [
          `Проверьте события, которых нет у организатора: ${extra
            .slice(0, 3)
            .map((event) => `«${event.title}»`)
            .join(", ")}${extra.length > 3 ? " и другие" : ""}.`,
        ]
      : []),
  ].join(" ");
}

/** This account's own copies of plans shared in rooms. */
export function roomCopies({
  userId,
  storage,
  store,
}: {
  userId?: string;
  storage: CopyStorage;
  /** Save the copy if the trip still has this revision (null: a new trip). */
  store: (trip: Trip, expected: number | null) => Promise<Trip>;
}) {
  /** The account's trip with this room's plan, and the id for a new copy. */
  async function findCopy(room: TripRoom) {
    const trips = await storage.loadTrips();
    const linked = await storage.getRoomCopy(room.id);
    const firstId = await copyTripId(userId ?? "", room.id);
    const byId = (id?: string) => trips.find((item) => item.id === id);
    return {
      existing:
        byId(linked) ??
        byId(firstId) ??
        trips.find((item) => item.followed?.roomId === room.id),
      original: room.owner_id === userId ? byId(room.trip.id) : undefined,
      // A deleted copy leaves its id marked deleted on other devices.
      newId: linked ? crypto.randomUUID() : firstId,
    };
  }

  /**
   * Keep one own copy per shared room. Saving again brings the organizer's
   * changes in and keeps the events, notes and expenses added in the copy.
   */
  async function saveCopy(
    room: TripRoom,
  ): Promise<{ trip: Trip; message: string }> {
    const { existing, newId } = await findCopy(room);
    const known =
      existing?.followed?.roomId === room.id
        ? existing.followed.plan
        : undefined;
    const saved = existing
      ? await store(
          followPlan(
            mergePlan(
              known ?? presumedBase(existing, room.trip),
              existing,
              room.trip,
            ),
            room,
          ),
          existing.revision ?? 0,
        )
      : await store(followPlan({ ...room.trip, id: newId }, room), null);
    await storage.setRoomCopy(room.id, saved.id);
    if (!known || !(await storage.getSeenPlan(room.id)))
      await storage.setSeenPlan(room.id, known ?? room.trip);
    // Linked by the organizer, or the friend has just said "that is me".
    const isMine = (item: { user_id: string }) => item.user_id === userId;
    const myPerson = (room.links.find(isMine) ?? room.claims?.find(isMine))
      ?.person_id;
    if (myPerson && !existing)
      await storage.setSelfChoice(saved.id, {
        memberId: myPerson,
        onlyMine: false,
      });
    return { trip: saved, message: savedMessage(saved, room, existing, known) };
  }

  /** The friend prefers their version: only later changes will come in. */
  async function keepMine(room: TripRoom): Promise<string> {
    const { existing } = await findCopy(room);
    if (!existing) throw new Error("Эта поездка уже удалена.");
    const saved = await store(
      followPlan(existing, room),
      existing.revision ?? 0,
    );
    await storage.setRoomCopy(room.id, saved.id);
    await storage.setSeenPlan(room.id, room.trip);
    return "Ваш план остался как есть. Дальше в него будут приходить новые изменения организатора.";
  }

  /** The trip to show after joining; own edits in a kept copy stay as is. */
  async function openShared(
    room: TripRoom,
  ): Promise<{ trip: Trip; message: string }> {
    const { existing, original } = await findCopy(room);
    const kept = original ?? existing;
    if (kept) {
      await storage.setRoomCopy(room.id, kept.id);
      return { trip: kept, message: `Поездка «${kept.title}» уже есть у вас.` };
    }
    // A copy would become a twin once sync brings the organizer's own trip.
    if (room.owner_id === userId)
      throw new Error(
        "Этой вашей поездки пока нет на устройстве. Дождитесь синхронизации или верните поездку: «Ещё» → «Недавно удалённые».",
      );
    return saveCopy(room);
  }
  return { saveCopy, keepMine, openShared };
}
