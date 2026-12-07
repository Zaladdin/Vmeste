/**
 * Cities of the account's trips: one city per place whatever the spelling
 * ("Munich", "München", "MUC"), from built-in spellings plus cities the user
 * joined by hand. Stored only as the user's joins; everything else is derived
 * from the trips each time, so the plan itself never changes.
 */
import { z } from "zod";
import { BUILTIN_CITIES } from "./city-aliases";
import { cityKey } from "./itinerary";

export const MAX_CITY_GROUPS = 200;
const MAX_ALIASES = 30;

const groupSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(80)).min(2).max(MAX_ALIASES),
    updatedAt: z.number().int().min(0),
  })
  .strict();
const directorySchema = z
  .object({
    version: z.literal(1),
    revision: z.number().int().min(0),
    groups: z.array(groupSchema).max(MAX_CITY_GROUPS),
  })
  .strict();
export type CityGroup = z.infer<typeof groupSchema>;
export type CityDirectory = z.infer<typeof directorySchema>;

export const EMPTY_CITY_DIRECTORY: CityDirectory = {
  version: 1,
  revision: 0,
  groups: [],
};

/** Stored joins; anything malformed starts over rather than breaking cities. */
export function parseCityDirectory(value: unknown): CityDirectory {
  const result = directorySchema.safeParse(value);
  return result.success ? result.data : EMPTY_CITY_DIRECTORY;
}

export interface CityRef {
  /** Stable for one place: `user:…`, `city:…` (built-in) or `name:…`. */
  key: string;
  name: string;
}

/** Spelling key: also ignores hyphens and dots ("Абу-Даби" = "Абу Даби"). */
export function spellingKey(name: string): string {
  return cityKey(name)
    .replace(/[-‐‑–.]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const CODE = /^[A-Z]{3}$/u;
const BRACKET_CODE = /\(([A-Z]{3})\)/u;

const builtinByKey = new Map<string, number>();
const builtinByCode = new Map<string, number>();
BUILTIN_CITIES.forEach((names, index) => {
  for (const name of names)
    if (CODE.test(name)) builtinByCode.set(name, index);
    else builtinByKey.set(spellingKey(name), index);
});

function builtinIndex(name: string): number | undefined {
  const trimmed = name.trim();
  if (CODE.test(trimmed)) return builtinByCode.get(trimmed);
  const byName = builtinByKey.get(spellingKey(trimmed));
  if (byName !== undefined) return byName;
  const code = BRACKET_CODE.exec(trimmed)?.[1];
  return code ? builtinByCode.get(code) : undefined;
}

export interface CityResolver {
  resolve(name: string): CityRef | null;
  /** Every known spelling, for spotting a city inside an address. */
  spellings(): string[];
}

/**
 * Resolution order: a user join, then a built-in city (or the join that
 * contains it), then the spelling itself. A user join of "Мюнхен" therefore
 * also takes "MUC" and "Munich".
 */
export function createCityResolver(directory: CityDirectory): CityResolver {
  const userByKey = new Map<string, CityGroup>();
  const userByBuiltin = new Map<number, CityGroup>();
  for (const group of directory.groups)
    for (const alias of group.aliases) {
      userByKey.set(spellingKey(alias), group);
      const index = builtinIndex(alias);
      if (index !== undefined) userByBuiltin.set(index, group);
    }
  const userRef = (group: CityGroup) => ({
    key: `user:${group.id}`,
    name: group.name,
  });
  return {
    resolve(name) {
      const key = spellingKey(name);
      if (!key && !CODE.test(name.trim())) return null;
      const user = userByKey.get(key);
      if (user) return userRef(user);
      const index = builtinIndex(name);
      if (index !== undefined) {
        const joined = userByBuiltin.get(index);
        return joined
          ? userRef(joined)
          : { key: `city:${index}`, name: BUILTIN_CITIES[index][0] };
      }
      return key ? { key: `name:${key}`, name: name.trim() } : null;
    },
    spellings() {
      return [
        ...BUILTIN_CITIES.flat().filter((name) => !CODE.test(name)),
        ...directory.groups.flatMap((group) => group.aliases),
      ];
    },
  };
}

const unique = (values: string[]) => {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = spellingKey(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * "These spellings are one city": joins them (and any join they already
 * belong to) under `name`. Returns the directory unchanged for fewer than two
 * distinct spellings.
 */
export function joinCities(
  directory: CityDirectory,
  spellings: readonly string[],
  name: string,
  now: number,
  newId: () => string = () => crypto.randomUUID(),
): CityDirectory {
  const keys = new Set(spellings.map(spellingKey));
  const absorbed = directory.groups.filter((group) =>
    group.aliases.some((alias) => keys.has(spellingKey(alias))),
  );
  const aliases = unique([
    name,
    ...spellings,
    ...absorbed.flatMap((group) => group.aliases),
  ]).slice(0, MAX_ALIASES);
  if (aliases.length < 2) return directory;
  const group: CityGroup = {
    id: absorbed[0]?.id ?? newId(),
    name: name.trim().slice(0, 80),
    aliases,
    updatedAt: now,
  };
  const rest = directory.groups.filter((item) => !absorbed.includes(item));
  return parseCityDirectory({
    ...directory,
    groups: [...rest, group].slice(-MAX_CITY_GROUPS),
  });
}

/** Undo a user join: its spellings go back to built-in or separate cities. */
export function separateCity(
  directory: CityDirectory,
  groupId: string,
): CityDirectory {
  return {
    ...directory,
    groups: directory.groups.filter((group) => group.id !== groupId),
  };
}

const textKey = (text: string) =>
  ` ${cityKey(text.replace(/[()]/gu, " "))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/**
 * The city named inside an address or title ("Hotel Adlon, Berlin" → Berlin).
 * Only whole words count, the longest spelling wins, and airport codes are
 * never matched inside free text.
 */
export function cityInText(
  text: string,
  resolver: CityResolver,
  extra: readonly string[] = [],
): CityRef | null {
  const haystack = textKey(text);
  if (haystack.trim().length === 0) return null;
  const found = [...resolver.spellings(), ...extra]
    .filter((name) => !CODE.test(name.trim()))
    .map((name) => ({ name, needle: textKey(name) }))
    .filter(({ needle }) => needle.trim().length >= 3)
    .filter(({ needle }) => haystack.includes(needle))
    .sort((a, b) => b.needle.length - a.needle.length)[0];
  return found ? resolver.resolve(found.name) : null;
}
