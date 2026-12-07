/**
 * Possible-same-person detection across names, aliases and contacts.
 *
 * Results are suggestions only: nothing here merges people. A name alone can
 * reach "high" only when every word matches (in any order, ignoring titles);
 * initials, a missing middle name or a one-letter typo stay "medium".
 */

export type MatchLevel = "high" | "medium" | "low";

export interface MatchResult {
  level: MatchLevel;
  reasons: string[];
}

export interface PersonEvidence {
  names: readonly string[];
  emails?: readonly string[];
  phones?: readonly string[];
}

const LEVEL_RANK: Record<MatchLevel, number> = { high: 3, medium: 2, low: 1 };

const HONORIFICS = new Set([
  "mr",
  "mrs",
  "ms",
  "miss",
  "mx",
  "mstr",
  "master",
  "dr",
  "prof",
  "sir",
  "madam",
  "mme",
  "mlle",
  "herr",
  "frau",
  "bay",
  "bayan",
  "г-н",
  "г-жа",
  "господин",
  "госпожа",
]);

/** Shortest word length that a one-letter typo may be tolerated in. */
const MIN_FUZZY_WORD = 4;
/** Phone numbers are compared by their last digits (country codes vary). */
const PHONE_DIGITS = 9;

/** Lowercase words without titles, dots or diacritics ("MÜLLER/ANNA MRS" → ["muller", "anna"]). */
export function nameTokens(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/ё/gu, "е")
    .replace(/[/,]/gu, " ")
    .split(/\s+/u)
    .map((word) => word.replace(/\.+$/u, "").replace(/\./gu, ""))
    .filter((word) => word && !HONORIFICS.has(word) && /\p{L}/u.test(word));
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}

type Pairing = "exact" | "initial" | "fuzzy";

function pairWord(word: string, candidates: string[]): number {
  const kinds: ((other: string) => boolean)[] = [
    (other) => other === word,
    (other) =>
      (other.length === 1 || word.length === 1) && other[0] === word[0],
    (other) =>
      Math.max(other.length, word.length) >= MIN_FUZZY_WORD &&
      Math.min(other.length, word.length) >= MIN_FUZZY_WORD - 1 &&
      editDistance(other, word) === 1,
  ];
  for (const kind of kinds) {
    const index = candidates.findIndex(kind);
    if (index >= 0) return index;
  }
  return -1;
}

function pairingOf(a: string, b: string): Pairing {
  if (a === b) return "exact";
  return a.length === 1 || b.length === 1 ? "initial" : "fuzzy";
}

/** Compare two written names. Null when they contradict each other. */
export function matchNames(a: string, b: string): MatchResult | null {
  const first = nameTokens(a);
  const second = nameTokens(b);
  if (!first.length || !second.length) return null;
  const sortedFirst = [...first].sort().join(" ");
  if (sortedFirst === [...second].sort().join(" "))
    return first.length >= 2
      ? { level: "high", reasons: ["Совпадает полное имя"] }
      : { level: "low", reasons: ["Совпадает только одно слово имени"] };

  const [shorter, longer] =
    first.length <= second.length ? [first, second] : [second, first];
  const unused = [...longer];
  const counts: Record<Pairing, number> = { exact: 0, initial: 0, fuzzy: 0 };
  let exactFullWords = 0;
  for (const word of shorter) {
    const index = pairWord(word, unused);
    if (index < 0) return null;
    const kind = pairingOf(word, unused[index]);
    counts[kind]++;
    if (kind === "exact" && word.length >= 2) exactFullWords++;
    unused.splice(index, 1);
  }
  if (exactFullWords === 0) return null;
  if (shorter.length === 1)
    return { level: "low", reasons: ["Совпадает только одно слово имени"] };
  if (counts.fuzzy > 1)
    return { level: "low", reasons: ["Несколько слов написаны по-разному"] };
  const reasons: string[] = [];
  if (counts.fuzzy) reasons.push("Похожее написание одного слова");
  if (counts.initial) reasons.push("Имя записано инициалом");
  if (unused.length) reasons.push("В одной записи есть второе имя");
  return { level: "medium", reasons };
}

function normalEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalPhone(value: string): string {
  const digits = value.replace(/\D/gu, "");
  return digits.length >= PHONE_DIGITS ? digits.slice(-PHONE_DIGITS) : "";
}

function sharesAny(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
  normal: (value: string) => string,
): boolean {
  const left = new Set((a ?? []).map(normal).filter(Boolean));
  return (b ?? []).some((value) => {
    const key = normal(value);
    return key !== "" && left.has(key);
  });
}

function bestNameMatch(
  a: readonly string[],
  b: readonly string[],
): MatchResult | null {
  let best: MatchResult | null = null;
  for (const left of a)
    for (const right of b) {
      const result = matchNames(left, right);
      if (
        result &&
        (!best || LEVEL_RANK[result.level] > LEVEL_RANK[best.level])
      )
        best = result;
    }
  return best;
}

const RAISE: Record<MatchLevel, MatchLevel> = {
  high: "high",
  medium: "high",
  low: "medium",
};

/** Combine every known name and contact of two people into one suggestion. */
export function matchPeople(
  a: PersonEvidence,
  b: PersonEvidence,
): MatchResult | null {
  const names = bestNameMatch(a.names, b.names);
  const contacts: string[] = [];
  if (sharesAny(a.emails, b.emails, normalEmail))
    contacts.push("Совпадает электронная почта");
  if (sharesAny(a.phones, b.phones, normalPhone))
    contacts.push("Совпадает телефон");
  if (!contacts.length) return names;
  if (!names)
    return { level: "low", reasons: [...contacts, "Имена различаются"] };
  return {
    level: RAISE[names.level],
    reasons: [...names.reasons, ...contacts],
  };
}

export function compareLevels(a: MatchLevel, b: MatchLevel): number {
  return LEVEL_RANK[b] - LEVEL_RANK[a];
}

export const matchLevelLabels: Record<MatchLevel, string> = {
  high: "Высокая уверенность",
  medium: "Средняя уверенность",
  low: "Низкая уверенность",
};
