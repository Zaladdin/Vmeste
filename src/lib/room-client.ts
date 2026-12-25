import { canonicalJson } from "./canonical";
import { z } from "zod";
import { getCloudClient } from "./cloud-client";
import { parseTrip, type Trip } from "./model";

const uuid = z.uuid();
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ offset: true });
const summarySchema = z
  .object({
    id: uuid,
    owner_id: uuid,
    title: z.string().trim().min(1).max(160),
    revision,
    updated_at: timestamp,
  })
  .strict();
const fileSchema = z
  .object({
    id: uuid,
    path: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    size: z.number().int().min(1).max(20_971_520),
    mime: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    uploaded_by: uuid,
    created_at: timestamp,
  })
  .strict();
export const ROOM_LOG_ACTIONS = [
  "room_created",
  "member_joined",
  "member_left",
  "member_removed",
  "role_changed",
  "person_linked",
  "person_unlinked",
  "claim_made",
  "claim_closed",
  "plan_published",
  "invite_rotated",
  "file_added",
  "file_removed",
] as const;
const logEntrySchema = z
  .object({
    id: z.number().int().positive(),
    actor: uuid.nullable(),
    action: z.enum(ROOM_LOG_ACTIONS),
    subject: uuid.nullable(),
    person_id: z.string().max(100).nullable(),
    details: z.record(z.string(), z.unknown()),
    created_at: timestamp,
  })
  .strict();
const roomSchema = z
  .object({
    id: uuid,
    owner_id: uuid,
    trip: z.unknown(),
    revision,
    updated_at: timestamp,
    members: z
      .array(
        z
          .object({
            user_id: uuid,
            joined_at: timestamp,
            // Present once the room-member-names migration is applied.
            display_name: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .nullable()
              .optional(),
            // Present once the room-roles migration is applied.
            role: z.enum(["owner", "admin", "viewer"]).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    links: z
      .array(
        z
          .object({ person_id: z.string().min(1).max(100), user_id: uuid })
          .strict(),
      )
      .max(50),
    // Present once the room-claims migration is applied.
    claims: z
      .array(
        z
          .object({
            person_id: z.string().min(1).max(100),
            user_id: uuid,
            created_at: timestamp,
          })
          .strict(),
      )
      .max(50)
      .optional(),
    // Present once the room-roles migration is applied.
    files: z.array(fileSchema).max(100).optional(),
  })
  .strict();
const inviteSchema = z
  .object({ invite_code: z.string().regex(/^[a-f0-9]{32}$/) })
  .strict();

export type RoomSummary = z.infer<typeof summarySchema>;
export type RoomFile = z.infer<typeof fileSchema>;
export type RoomLogEntry = z.infer<typeof logEntrySchema>;
export type RoomRole = "owner" | "admin" | "viewer";
/** Shared files: PDF and images up to 20 MiB, as the Storage bucket allows. */
export const ROOM_FILE_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const MAX_ROOM_FILE_BYTES = 20_971_520;
const ROOM_FILES_BUCKET = "room-files";
const SIGNED_URL_SECONDS = 60;
export type TripRoom = Omit<z.infer<typeof roomSchema>, "trip"> & {
  trip: Trip;
};

const messages = {
  ROOM_FORBIDDEN:
    "Нет доступа к этой комнате. Возможно, владелец удалил вас из участников.",
  ROOM_NOT_FOUND: "Комната не найдена или доступ к ней закрыт.",
  ROOM_INVALID_CODE:
    "Ссылка или код не подходит. Возможно, организатор уже заменил приглашение.",
  ROOM_CONFLICT: "Комната уже изменилась. Обновите её перед сохранением.",
  ROOM_LIMIT: "Достигнут предел комнат или участников.",
  ROOM_INVALID_TRIP: "Не удалось опубликовать план. Проверьте данные поездки.",
  ROOM_PRICES_NOT_READY:
    "Общий план не обновился: база ещё не принимает цены событий. Примените миграцию event_prices в Supabase и обновите страницу.",
  ROOM_LINK_CONFLICT:
    "Этот участник или аккаунт уже связан. Сначала отмените прежнюю привязку.",
  ROOM_OWNER_CANNOT_LEAVE:
    "Владелец не может выйти из своей комнаты. Можно удалить комнату.",
  ROOM_AUTH_REQUIRED: "Войдите в нужный аккаунт и повторите действие.",
  ROOM_NOT_READY:
    "Комнаты ещё не подключены. Нужно завершить настройку Supabase.",
  ROOM_INVALID_RESPONSE:
    "Не удалось проверить ответ комнаты. Обновите страницу и повторите действие.",
  ROOM_INVALID_NAME:
    "Имя в комнате — от 1 до 60 символов, без служебных знаков.",
  ROOM_NAMES_NOT_READY:
    "Имена в комнате ещё не включены: примените миграцию room_member_names в Supabase.",
  ROOM_CLAIMS_NOT_READY:
    "Запросы «Это я» ещё не включены: примените миграцию room_claims в Supabase.",
  ROOM_ROLES_NOT_READY:
    "Роли, журнал и файлы ещё не включены: примените миграцию room_roles_audit в Supabase.",
  ROOM_INVALID_ROLE: "Эту роль назначить нельзя.",
  ROOM_INVALID_FILE: "Можно добавить PDF, JPG, PNG или WebP размером до 20 МБ.",
  ROOM_FILE_FAILED:
    "Не удалось передать файл. Проверьте интернет и настройку хранилища room-files.",
  ROOM_EXPENSES_NOT_READY:
    "Общие расходы ещё не включены: примените миграцию room_expenses в Supabase.",
  ROOM_INVALID_EXPENSE: "Расход не принят. Проверьте сумму и участников.",
  ROOM_EXPENSE_FORBIDDEN:
    "Чужой расход может изменить только организатор или администратор.",
  ROOM_LOCATIONS_NOT_READY:
    "Экран «Кто где» ещё не включён: примените миграцию room_locations в Supabase.",
  ROOM_LOCATION_ENDED: "Показ места закончился. Его можно включить снова.",
  ROOM_INVALID_LOCATION: "Телефон передал неверное место. Попробуйте ещё раз.",
  ROOM_UNAVAILABLE:
    "Не удалось связаться с комнатой. Проверьте интернет и повторите действие.",
} as const;
export type RoomErrorCode = keyof typeof messages;
export class RoomClientError extends Error {
  constructor(public readonly code: RoomErrorCode) {
    super(messages[code]);
    this.name = "RoomClientError";
  }
}
function fail(code: RoomErrorCode): never {
  throw new RoomClientError(code);
}
function validId(id: string) {
  if (!uuid.safeParse(id).success) fail("ROOM_INVALID_RESPONSE");
  return id;
}
function validRevision(value: number) {
  if (!revision.safeParse(value).success) fail("ROOM_CONFLICT");
  return value;
}
function checkedTrip(
  raw: unknown,
  code: "ROOM_INVALID_TRIP" | "ROOM_INVALID_RESPONSE",
) {
  try {
    // The local save counter is not part of the shared plan (the server
    // accepts only plan fields).
    // Expenses stay private to this device for now.
    const {
      revision: _localRevision,
      expenses: _expenses,
      followed: _followed,
      ...trip
    } = parseTrip(raw);
    if (new TextEncoder().encode(JSON.stringify(trip)).byteLength > 1_048_576)
      fail(code);
    return trip;
  } catch {
    return fail(code);
  }
}
function safeRpcFailure(error: unknown): never {
  const parsed = z
    .object({ code: z.string().optional(), message: z.string().optional() })
    .safeParse(error);
  if (parsed.success) {
    if (["PGRST202", "42883"].includes(parsed.data.code ?? ""))
      fail("ROOM_NOT_READY");
    const message = parsed.data.message;
    if (message && Object.hasOwn(messages, message))
      fail(message as RoomErrorCode);
    if (parsed.data.code === "42501") fail("ROOM_FORBIDDEN");
  }
  return fail("ROOM_UNAVAILABLE");
}

type CloudSdk = NonNullable<ReturnType<typeof getCloudClient>>;

/** The SDK and token of the signed-in account, checked to be `userId`. */
async function verified(
  userId: string,
): Promise<{ sdk: CloudSdk; token: string }> {
  if (!uuid.safeParse(userId).success) fail("ROOM_AUTH_REQUIRED");
  const sdk = getCloudClient();
  if (!sdk) fail("ROOM_NOT_READY");
  const session = await sdk.auth.getSession();
  const token = session.data.session?.access_token;
  if (session.error || !token) fail("ROOM_AUTH_REQUIRED");
  const user = await sdk.auth.getUser(token);
  if (user.error || user.data.user?.id !== userId) fail("ROOM_AUTH_REQUIRED");
  return { sdk, token };
}

/** Pin the verified token: a later SDK account switch cannot send A's plan as B. */
export async function roomRpc(
  userId: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  try {
    const { sdk, token } = await verified(userId);
    const response = await sdk
      .rpc(name, args)
      .setHeader("Authorization", `Bearer ${token}`);
    if (response.error) safeRpcFailure(response.error);
    return response.data;
  } catch (error) {
    if (error instanceof RoomClientError) throw error;
    return fail("ROOM_UNAVAILABLE");
  }
}

/** A member's role; without the roles migration everyone but the organizer reads. */
export function roomRole(
  room: Pick<TripRoom, "owner_id" | "members">,
  userId: string,
): RoomRole | null {
  if (room.owner_id === userId) return "owner";
  const member = room.members.find((item) => item.user_id === userId);
  if (!member) return null;
  return member.role === "admin" ? "admin" : "viewer";
}
/** Organizer and admins link people, confirm requests and manage files. */
export function canManageRoom(
  room: Pick<TripRoom, "owner_id" | "members">,
  userId: string,
): boolean {
  const role = roomRole(room, userId);
  return role === "owner" || role === "admin";
}

function checkedRoom(
  data: unknown,
  userId: string,
  expectedId?: string,
): TripRoom {
  const parsed = roomSchema.safeParse(data);
  if (!parsed.success) fail("ROOM_INVALID_RESPONSE");
  const room = {
    ...parsed.data,
    trip: checkedTrip(parsed.data.trip, "ROOM_INVALID_RESPONSE"),
  };
  const members = new Set(room.members.map((member) => member.user_id));
  const people = new Set(room.trip.members.map((person) => person.id));
  if (
    (expectedId !== undefined && room.id !== expectedId) ||
    members.size !== room.members.length ||
    !members.has(userId) ||
    !members.has(room.owner_id) ||
    new Set(room.links.map((link) => link.person_id)).size !==
      room.links.length ||
    new Set(room.links.map((link) => link.user_id)).size !==
      room.links.length ||
    room.links.some(
      (link) => !members.has(link.user_id) || !people.has(link.person_id),
    ) ||
    new Set(room.claims?.map((claim) => claim.user_id)).size !==
      (room.claims?.length ?? 0) ||
    room.claims?.some(
      (claim) =>
        !members.has(claim.user_id) ||
        !people.has(claim.person_id) ||
        (!canManageRoom(room, userId) && claim.user_id !== userId),
    ) ||
    room.members.some(
      (member) =>
        member.role !== undefined &&
        (member.role === "owner") !== (member.user_id === room.owner_id),
    ) ||
    new Set(room.files?.map((file) => file.id)).size !==
      (room.files?.length ?? 0) ||
    room.files?.some((file) => file.path !== `${room.id}/${file.id}`)
  )
    fail("ROOM_INVALID_RESPONSE");
  return room;
}
function checkedOwnerRoom(data: unknown, userId: string, roomId?: string) {
  const room = checkedRoom(data, userId, roomId);
  if (room.owner_id !== userId) fail("ROOM_INVALID_RESPONSE");
  return room;
}
function checkedManagerRoom(data: unknown, userId: string, roomId: string) {
  const room = checkedRoom(data, userId, roomId);
  if (!canManageRoom(room, userId)) fail("ROOM_INVALID_RESPONSE");
  return room;
}

export async function roomCapabilities(userId: string): Promise<boolean> {
  const data = await roomRpc(userId, "trip_rooms_capability");
  if (
    !z
      .object({ version: z.literal(1) })
      .strict()
      .safeParse(data).success
  )
    fail("ROOM_NOT_READY");
  return true;
}
export async function listRooms(userId: string): Promise<RoomSummary[]> {
  const data = await roomRpc(userId, "list_trip_rooms");
  const parsed = z.array(summarySchema).max(100).safeParse(data);
  if (
    !parsed.success ||
    new Set(parsed.data.map((room) => room.id)).size !== parsed.data.length
  )
    fail("ROOM_INVALID_RESPONSE");
  return parsed.data;
}
export async function readRoom(
  userId: string,
  roomId: string,
): Promise<TripRoom> {
  return checkedRoom(
    await roomRpc(userId, "read_trip_room", { p_room_id: validId(roomId) }),
    userId,
    roomId,
  );
}
/**
 * The plan has already passed the same checks here, so a server that refuses
 * one with prices has not learned about them yet.
 */
async function sendPlan(
  userId: string,
  name: string,
  plan: ReturnType<typeof checkedTrip>,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  try {
    return await roomRpc(userId, name, { ...params, p_trip: plan });
  } catch (error) {
    if (
      error instanceof RoomClientError &&
      error.code === "ROOM_INVALID_TRIP" &&
      plan.events.some((event) => event.price)
    )
      fail("ROOM_PRICES_NOT_READY");
    throw error;
  }
}
export async function createRoom(
  userId: string,
  trip: Trip,
): Promise<{ room: TripRoom; invite_code: string }> {
  const snapshot = checkedTrip(trip, "ROOM_INVALID_TRIP");
  const data = await sendPlan(userId, "create_trip_room", snapshot);
  const parsed = inviteSchema.extend({ room: z.unknown() }).safeParse(data);
  if (!parsed.success) fail("ROOM_INVALID_RESPONSE");
  const room = checkedOwnerRoom(parsed.data.room, userId);
  if (room.trip.id !== snapshot.id) fail("ROOM_INVALID_RESPONSE");
  return { room, invite_code: parsed.data.invite_code };
}
export async function joinRoom(
  userId: string,
  code: string,
): Promise<TripRoom> {
  if (typeof code !== "string" || code.length > 128) fail("ROOM_INVALID_CODE");
  const normalized = code.replace(/[\s-]/g, "").toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalized)) fail("ROOM_INVALID_CODE");
  return checkedRoom(
    await roomRpc(userId, "join_trip_room", { p_invite_code: normalized }),
    userId,
  );
}
export async function publishRoom(
  userId: string,
  roomId: string,
  trip: Trip,
  expectedRevision: number,
): Promise<TripRoom> {
  const snapshot = checkedTrip(trip, "ROOM_INVALID_TRIP");
  const room = checkedOwnerRoom(
    await sendPlan(userId, "publish_trip_room", snapshot, {
      p_room_id: validId(roomId),
      p_expected_revision: validRevision(expectedRevision),
    }),
    userId,
    roomId,
  );
  if (room.trip.id !== snapshot.id) fail("ROOM_INVALID_RESPONSE");
  return room;
}
export async function linkRoomPerson(
  userId: string,
  roomId: string,
  personId: string,
  targetUserId: string | null,
  expectedRevision: number,
): Promise<TripRoom> {
  if (!z.string().min(1).max(100).safeParse(personId).success)
    fail("ROOM_INVALID_TRIP");
  return checkedManagerRoom(
    await roomRpc(userId, "link_trip_room_person", {
      p_room_id: validId(roomId),
      p_person_id: personId,
      p_user_id: targetUserId === null ? null : validId(targetUserId),
      p_expected_revision: validRevision(expectedRevision),
    }),
    userId,
    roomId,
  );
}
export async function rotateRoomInvite(
  userId: string,
  roomId: string,
): Promise<{ invite_code: string }> {
  const parsed = inviteSchema.safeParse(
    await roomRpc(userId, "rotate_trip_room_invite", {
      p_room_id: validId(roomId),
    }),
  );
  if (!parsed.success) fail("ROOM_INVALID_RESPONSE");
  return parsed.data;
}
export async function leaveRoom(userId: string, roomId: string): Promise<void> {
  await roomRpc(userId, "leave_trip_room", { p_room_id: validId(roomId) });
}
export async function removeRoomMember(
  userId: string,
  roomId: string,
  targetUserId: string,
): Promise<TripRoom> {
  return checkedManagerRoom(
    await roomRpc(userId, "remove_trip_room_member", {
      p_room_id: validId(roomId),
      p_user_id: validId(targetUserId),
    }),
    userId,
    roomId,
  );
}
export async function deleteRoom(
  userId: string,
  roomId: string,
): Promise<void> {
  await roomRpc(userId, "delete_trip_room", { p_room_id: validId(roomId) });
}

function claimsNotReady(error: unknown): never {
  if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
    fail("ROOM_CLAIMS_NOT_READY");
  throw error;
}

/**
 * Ask the organizer to confirm that this account is `personId` of the plan
 * ("Это я"); `null` withdraws the request. Nothing is linked until then.
 */
export async function claimRoomPerson(
  userId: string,
  roomId: string,
  personId: string | null,
): Promise<TripRoom> {
  if (
    personId !== null &&
    !z.string().min(1).max(100).safeParse(personId).success
  )
    fail("ROOM_INVALID_TRIP");
  try {
    return checkedRoom(
      await roomRpc(userId, "claim_trip_room_person", {
        p_room_id: validId(roomId),
        p_person_id: personId,
      }),
      userId,
      roomId,
    );
  } catch (error) {
    return claimsNotReady(error);
  }
}

/** The organizer confirms (links) or declines a member's "Это я" request. */
export async function resolveRoomClaim(
  userId: string,
  roomId: string,
  claimantId: string,
  accept: boolean,
  expectedRevision: number,
): Promise<TripRoom> {
  try {
    return checkedManagerRoom(
      await roomRpc(userId, "resolve_trip_room_claim", {
        p_room_id: validId(roomId),
        p_user_id: validId(claimantId),
        p_accept: accept,
        p_expected_revision: validRevision(expectedRevision),
      }),
      userId,
      roomId,
    );
  } catch (error) {
    return claimsNotReady(error);
  }
}

/** The name this account shows to other members of the room. */
export async function setRoomDisplayName(
  userId: string,
  roomId: string,
  name: string,
): Promise<TripRoom> {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed.length > 60) fail("ROOM_INVALID_NAME");
  try {
    return checkedRoom(
      await roomRpc(userId, "set_trip_room_display_name", {
        p_room_id: validId(roomId),
        p_name: trimmed || null,
      }),
      userId,
      roomId,
    );
  } catch (error) {
    if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
      fail("ROOM_NAMES_NOT_READY");
    throw error;
  }
}

function rolesNotReady(error: unknown): never {
  if (error instanceof RoomClientError && error.code === "ROOM_NOT_READY")
    fail("ROOM_ROLES_NOT_READY");
  throw error;
}

/** The organizer makes a member an admin or a reader. */
export async function setRoomMemberRole(
  userId: string,
  roomId: string,
  memberId: string,
  role: "admin" | "viewer",
  expectedRevision: number,
): Promise<TripRoom> {
  if (role !== "admin" && role !== "viewer") fail("ROOM_INVALID_ROLE");
  try {
    return checkedOwnerRoom(
      await roomRpc(userId, "set_trip_room_member_role", {
        p_room_id: validId(roomId),
        p_user_id: validId(memberId),
        p_role: role,
        p_expected_revision: validRevision(expectedRevision),
      }),
      userId,
      roomId,
    );
  } catch (error) {
    return rolesNotReady(error);
  }
}

/** Organizer and admins: who did what in the room, newest first. */
export async function readRoomLog(
  userId: string,
  roomId: string,
): Promise<RoomLogEntry[]> {
  try {
    const parsed = z
      .array(logEntrySchema)
      .max(200)
      .safeParse(
        await roomRpc(userId, "read_trip_room_log", {
          p_room_id: validId(roomId),
          p_limit: 200,
        }),
      );
    if (!parsed.success) fail("ROOM_INVALID_RESPONSE");
    return parsed.data;
  } catch (error) {
    return rolesNotReady(error);
  }
}

/** Whether a file may be shared in a room (type and size). */
export function roomFileAllowed(file: { type: string; size: number }): boolean {
  return (
    (ROOM_FILE_TYPES as readonly string[]).includes(file.type) &&
    file.size > 0 &&
    file.size <= MAX_ROOM_FILE_BYTES
  );
}

/**
 * Organizer/admin: register the file, then upload it to the registered path
 * of the private bucket. A failed upload removes the registration again.
 */
export async function addRoomFile(
  userId: string,
  roomId: string,
  file: File,
): Promise<TripRoom> {
  const name = file.name.trim().slice(0, 200);
  if (!roomFileAllowed(file) || !name || /[\\/\u0000-\u001f]/u.test(name))
    fail("ROOM_INVALID_FILE");
  let room: TripRoom;
  try {
    room = checkedManagerRoom(
      await roomRpc(userId, "add_trip_room_file", {
        p_room_id: validId(roomId),
        p_name: name,
        p_size: file.size,
        p_mime: file.type,
      }),
      userId,
      roomId,
    );
  } catch (error) {
    return rolesNotReady(error);
  }
  const added = room.files
    ?.filter((item) => item.name === name && item.uploaded_by === userId)
    .at(-1);
  if (!added) fail("ROOM_INVALID_RESPONSE");
  try {
    const { sdk } = await verified(userId);
    const upload = await sdk.storage
      .from(ROOM_FILES_BUCKET)
      .upload(added.path, file, { contentType: file.type, upsert: false });
    if (upload.error) throw upload.error;
    return room;
  } catch (error) {
    await roomRpc(userId, "remove_trip_room_file", {
      p_room_id: roomId,
      p_file_id: added.id,
    }).catch(() => undefined);
    if (error instanceof RoomClientError) throw error;
    return fail("ROOM_FILE_FAILED");
  }
}

/** Organizer/admin: delete the stored object, then forget the file. */
export async function removeRoomFile(
  userId: string,
  roomId: string,
  file: RoomFile,
): Promise<TripRoom> {
  if (file.path !== `${validId(roomId)}/${validId(file.id)}`)
    fail("ROOM_INVALID_FILE");
  try {
    const { sdk } = await verified(userId);
    const removed = await sdk.storage
      .from(ROOM_FILES_BUCKET)
      .remove([file.path]);
    if (removed.error) throw removed.error;
  } catch (error) {
    if (error instanceof RoomClientError) throw error;
    fail("ROOM_FILE_FAILED");
  }
  try {
    return checkedManagerRoom(
      await roomRpc(userId, "remove_trip_room_file", {
        p_room_id: roomId,
        p_file_id: file.id,
      }),
      userId,
      roomId,
    );
  } catch (error) {
    return rolesNotReady(error);
  }
}

/** Before deleting a room: drop its stored objects, which outlive the room. */
export async function removeAllRoomFiles(
  userId: string,
  room: TripRoom,
): Promise<void> {
  const paths = (room.files ?? []).map((file) => file.path);
  if (!paths.length) return;
  try {
    const { sdk } = await verified(userId);
    const removed = await sdk.storage.from(ROOM_FILES_BUCKET).remove(paths);
    if (removed.error) throw removed.error;
  } catch (error) {
    if (error instanceof RoomClientError) throw error;
    fail("ROOM_FILE_FAILED");
  }
}

/** Any member: a link to the file that stops working after a minute. */
export async function roomFileLink(
  userId: string,
  roomId: string,
  file: RoomFile,
): Promise<string> {
  if (file.path !== `${validId(roomId)}/${validId(file.id)}`)
    fail("ROOM_INVALID_FILE");
  try {
    const { sdk } = await verified(userId);
    const signed = await sdk.storage
      .from(ROOM_FILES_BUCKET)
      .createSignedUrl(file.path, SIGNED_URL_SECONDS, { download: file.name });
    if (signed.error || !signed.data?.signedUrl) throw signed.error;
    return signed.data.signedUrl;
  } catch (error) {
    if (error instanceof RoomClientError) throw error;
    return fail("ROOM_FILE_FAILED");
  }
}

/** Errors that mean access is gone, as opposed to a network hiccup. */
export function roomAccessLost(error: unknown): boolean {
  return (
    error instanceof RoomClientError &&
    ["ROOM_FORBIDDEN", "ROOM_NOT_FOUND", "ROOM_AUTH_REQUIRED"].includes(
      error.code,
    )
  );
}

/** Whether the local trip already matches the published room plan. */
export function samePlan(local: Trip, shared: Trip): boolean {
  const { revision: _a, expenses: _c, followed: _e, ...left } = local;
  const { revision: _b, expenses: _d, followed: _f, ...right } = shared;
  return canonicalJson(left) === canonicalJson(right);
}
