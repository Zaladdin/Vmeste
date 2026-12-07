/**
 * Sync of the people directory between this account's devices: one cloud row
 * per account, written by revision. Both copies are merged (see
 * mergeDirectories), so an edit on one device never silently erases another.
 */
import { z } from "zod";
import { getCloudClient } from "./cloud-client";
import { parseDirectory, type PeopleDirectory } from "./people-directory";
import { mergeDirectories, sameDirectory } from "./people-directory-sync";
import { SyncConflictError } from "./sync-client";

/** Largest directory the server accepts (JSON text, bytes). */
export const MAX_SYNCED_PEOPLE_BYTES = 2_097_152;
/** The server's JSON text is longer than JSON.stringify; keep a margin. */
const CLIENT_MAX_BYTES = Math.floor(MAX_SYNCED_PEOPLE_BYTES * 0.8);

export interface PeopleSyncState {
  /** Server revision of the copy this device last saw or sent. */
  cloudRevision: number;
  /** Local directory revision at that moment; another one means local edits. */
  localRevision: number;
}
export const EMPTY_PEOPLE_SYNC: PeopleSyncState = {
  cloudRevision: 0,
  localRevision: -1,
};

export function parsePeopleSyncState(value: unknown): PeopleSyncState {
  const parsed = z
    .object({
      cloudRevision: z.number().int().min(0),
      localRevision: z.number().int().min(-1),
    })
    .safeParse(value);
  return parsed.success ? parsed.data : EMPTY_PEOPLE_SYNC;
}

export interface PeopleRemote {
  get(): Promise<{ data: unknown; revision: number } | null>;
  push(data: object, base: number): Promise<number>;
}
export interface PeopleLocal {
  /** The directory, already brought in line with the local trips. */
  load(): Promise<PeopleDirectory>;
  /** Store a merged copy; throws if the directory changed since `expected`. */
  apply(directory: PeopleDirectory, expected: number): Promise<PeopleDirectory>;
}
export interface PeopleSyncResult {
  state: PeopleSyncState;
  /** The local directory was replaced with a merged copy. */
  changed: boolean;
}

/** The people_sync migration has not been applied to the Supabase project. */
export class PeopleSyncNotReadyError extends Error {
  constructor() {
    super(
      "Синхронизация участников не настроена: выполните миграцию people_sync в Supabase.",
    );
    this.name = "PeopleSyncNotReadyError";
  }
}

function cloudCopy(directory: PeopleDirectory): object {
  return { ...directory, revision: 0 };
}

/**
 * One round: merge the cloud copy into this device if it changed, then send
 * the result if it differs from the cloud. A write race with another device
 * ends the round quietly; the next round merges again.
 */
export async function syncPeople(
  local: PeopleLocal,
  remote: PeopleRemote,
  previous: PeopleSyncState,
): Promise<PeopleSyncResult> {
  const row = await remote.get();
  let current = await local.load();
  let changed = false;
  if (row && row.revision !== previous.cloudRevision) {
    let incoming: PeopleDirectory;
    try {
      incoming = parseDirectory(row.data);
    } catch {
      throw new Error(
        "Список участников в облаке записан более новой версией приложения. Обновите страницу.",
      );
    }
    const merged = mergeDirectories(current, incoming);
    if (!sameDirectory(merged, current)) {
      current = await local.apply(merged, current.revision);
      changed = true;
    }
    if (sameDirectory(current, incoming))
      return {
        state: { cloudRevision: row.revision, localRevision: current.revision },
        changed,
      };
  } else if (row && current.revision === previous.localRevision)
    return { state: previous, changed };

  const data = cloudCopy(current);
  if (new TextEncoder().encode(JSON.stringify(data)).length > CLIENT_MAX_BYTES)
    throw new Error(
      "Список участников слишком большой для синхронизации. Сократите заметки.",
    );
  try {
    const revision = await remote.push(data, row?.revision ?? 0);
    return {
      state: { cloudRevision: revision, localRevision: current.revision },
      changed,
    };
  } catch (failure) {
    if (failure instanceof SyncConflictError)
      return {
        state: {
          cloudRevision: previous.cloudRevision,
          localRevision: changed ? -1 : previous.localRevision,
        },
        changed,
      };
    throw failure;
  }
}

const rowSchema = z
  .object({
    data: z.unknown(),
    revision: z.number().int().positive(),
    updated_at: z.string(),
  })
  .strict()
  .nullable();
const writeSchema = z.object({ revision: z.number().int().positive() });

/** Supabase-backed remote, bound to one account like the trip sync. */
export function supabasePeopleRemote(userId: string): PeopleRemote {
  async function call(name: string, args: Record<string, unknown>) {
    const sdk = getCloudClient();
    if (!sdk) throw new PeopleSyncNotReadyError();
    const { data: session } = await sdk.auth.getSession();
    if (session.session?.user.id !== userId)
      throw new Error("Вход сменился. Синхронизация остановлена.");
    const response = await sdk.rpc(name, args);
    if (response.error) {
      const { code, message } = response.error;
      if (["PGRST202", "42883", "42P01"].includes(code ?? ""))
        throw new PeopleSyncNotReadyError();
      if (message === "SYNC_CONFLICT") throw new SyncConflictError();
      if (message === "SYNC_INVALID_PEOPLE")
        throw new Error("Список участников повреждён и не синхронизирован.");
      throw new Error("Не удалось синхронизировать участников.");
    }
    return response.data as unknown;
  }
  return {
    async get() {
      const parsed = rowSchema.safeParse(await call("get_synced_people", {}));
      if (!parsed.success)
        throw new Error("Сервер вернул неожиданные данные участников.");
      return parsed.data
        ? { data: parsed.data.data, revision: parsed.data.revision }
        : null;
    },
    async push(data, base) {
      return writeSchema.parse(
        await call("push_synced_people", {
          p_data: data,
          p_base_revision: base,
        }),
      ).revision;
    },
  };
}
