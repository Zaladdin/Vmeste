import type { DBSchema } from "idb";
import type { StoredDocument, Trip } from "./model";

/** Keys of the "settings" store shared by the storage modules. */
export const SELF_CHOICES_KEY = "self-choices";
export const ROOM_COPIES_KEY = "room-copies";
export const PEOPLE_DIRECTORY_KEY = "people-directory";

export interface VmesteDatabase extends DBSchema {
  trips: { key: string; value: Trip };
  /** Flags, preferences, sync state and recently deleted trips by key. */
  settings: { key: string; value: boolean | Record<string, unknown> };
  documents: {
    key: string;
    value: StoredDocument;
    indexes: { "by-trip": string };
  };
}
