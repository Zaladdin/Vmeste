import { z } from "zod";
import { getCloudClient } from "./cloud-client";

/** Rows per request; the server never returns more. */
export const SYNC_PAGE = 100;
/** Largest trip the server accepts (JSON text, bytes). */
export const MAX_SYNCED_TRIP_BYTES = 262144;

export class SyncConflictError extends Error {
  constructor() {
    super("Поездка изменилась на другом устройстве.");
    this.name = "SyncConflictError";
  }
}
/** The trip_sync migration has not been applied to the Supabase project. */
export class SyncNotReadyError extends Error {
  constructor() {
    super(
      "Синхронизация не настроена: выполните миграцию trip_sync в Supabase.",
    );
    this.name = "SyncNotReadyError";
  }
}

const rowSchema = z
  .object({
    trip_id: z.string().min(1).max(100),
    data: z.unknown().nullable(),
    revision: z.number().int().positive(),
    deleted: z.boolean(),
    updated_at: z.string().min(1),
  })
  .strict();
export type RemoteTrip = z.infer<typeof rowSchema>;
const writeSchema = z.object({
  revision: z.number().int().min(0),
  updated_at: z.string(),
});

export interface SyncRemote {
  list(since?: string): Promise<RemoteTrip[]>;
  push(tripId: string, data: object, base: number): Promise<number>;
  remove(tripId: string, base: number): Promise<number>;
}

function failure(error: { code?: string; message?: string }): never {
  if (["PGRST202", "42883", "42P01"].includes(error.code ?? ""))
    throw new SyncNotReadyError();
  if (error.message === "SYNC_CONFLICT") throw new SyncConflictError();
  if (error.message === "SYNC_LIMIT")
    throw new Error(
      "Достигнут предел синхронизации: не больше 200 поездок. Удалите старые поездки.",
    );
  if (error.message === "SYNC_INVALID_TRIP")
    throw new Error(
      "Поездка слишком большая или повреждена и не синхронизирована.",
    );
  throw new Error("Не удалось синхронизировать поездки.");
}

/**
 * Supabase-backed remote for one account. Every call first checks that the
 * SDK session still belongs to that account, so a later account switch can
 * never send one person's trips as another.
 */
export function supabaseSyncRemote(userId: string): SyncRemote {
  async function call(name: string, args: Record<string, unknown>) {
    const sdk = getCloudClient();
    if (!sdk) throw new SyncNotReadyError();
    const { data: session } = await sdk.auth.getSession();
    if (session.session?.user.id !== userId)
      throw new Error("Вход сменился. Синхронизация остановлена.");
    const response = await sdk.rpc(name, args);
    if (response.error) failure(response.error);
    return response.data as unknown;
  }
  return {
    async list(since) {
      const data = await call("list_synced_trips", { p_since: since ?? null });
      const parsed = z.array(rowSchema).safeParse(data);
      if (!parsed.success)
        throw new Error("Сервер вернул неожиданные данные синхронизации.");
      return parsed.data;
    },
    async push(tripId, data, base) {
      const parsed = writeSchema.parse(
        await call("push_synced_trip", {
          p_trip_id: tripId,
          p_data: data,
          p_base_revision: base,
        }),
      );
      return parsed.revision;
    },
    async remove(tripId, base) {
      const parsed = writeSchema.parse(
        await call("delete_synced_trip", {
          p_trip_id: tripId,
          p_base_revision: base,
        }),
      );
      return parsed.revision;
    },
  };
}
