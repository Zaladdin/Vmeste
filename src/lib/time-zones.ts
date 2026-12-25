/** Time zones people pick for trips, named by a city in Russian. */
export const ZONE_CITIES: Record<string, string> = {
  "Pacific/Honolulu": "Гонолулу",
  "America/Los_Angeles": "Лос-Анджелес",
  "America/Denver": "Денвер",
  "America/Mexico_City": "Мехико",
  "America/Chicago": "Чикаго",
  "America/New_York": "Нью-Йорк",
  "America/Toronto": "Торонто",
  "America/Sao_Paulo": "Сан-Паулу",
  "America/Argentina/Buenos_Aires": "Буэнос-Айрес",
  "Atlantic/Reykjavik": "Рейкьявик",
  UTC: "UTC",
  "Europe/London": "Лондон",
  "Europe/Lisbon": "Лиссабон",
  "Europe/Dublin": "Дублин",
  "Europe/Paris": "Париж",
  "Europe/Berlin": "Берлин",
  "Europe/Rome": "Рим",
  "Europe/Madrid": "Мадрид",
  "Europe/Amsterdam": "Амстердам",
  "Europe/Vienna": "Вена",
  "Europe/Zurich": "Цюрих",
  "Europe/Brussels": "Брюссель",
  "Europe/Budapest": "Будапешт",
  "Europe/Prague": "Прага",
  "Europe/Warsaw": "Варшава",
  "Europe/Belgrade": "Белград",
  "Africa/Cairo": "Каир",
  "Europe/Athens": "Афины",
  "Europe/Kyiv": "Киев",
  "Europe/Riga": "Рига",
  "Europe/Helsinki": "Хельсинки",
  "Asia/Jerusalem": "Иерусалим",
  "Europe/Istanbul": "Стамбул",
  "Europe/Moscow": "Москва",
  "Europe/Samara": "Самара",
  "Asia/Yekaterinburg": "Екатеринбург",
  "Asia/Omsk": "Омск",
  "Asia/Novosibirsk": "Новосибирск",
  "Asia/Krasnoyarsk": "Красноярск",
  "Asia/Irkutsk": "Иркутск",
  "Asia/Yakutsk": "Якутск",
  "Asia/Vladivostok": "Владивосток",
  "Asia/Magadan": "Магадан",
  "Asia/Kamchatka": "Петропавловск-Камчатский",
  "Europe/Minsk": "Минск",
  "Asia/Riyadh": "Эр-Рияд",
  "Asia/Qatar": "Доха",
  "Asia/Tehran": "Тегеран",
  "Asia/Dubai": "Дубай",
  "Asia/Baku": "Баку",
  "Asia/Tbilisi": "Тбилиси",
  "Asia/Yerevan": "Ереван",
  "Asia/Tashkent": "Ташкент",
  "Asia/Kolkata": "Дели",
  "Asia/Almaty": "Алматы",
  "Asia/Bangkok": "Бангкок",
  "Asia/Singapore": "Сингапур",
  "Asia/Shanghai": "Пекин",
  "Asia/Hong_Kong": "Гонконг",
  "Asia/Seoul": "Сеул",
  "Asia/Tokyo": "Токио",
  "Australia/Sydney": "Сидней",
  "Pacific/Auckland": "Окленд",
};

export type ZoneOption = { value: string; label: string; minutes: number };

/** A city for the zone: "Рим" for Europe/Rome, else the zone's last part. */
export function zoneCity(zone: string): string {
  return (
    ZONE_CITIES[zone] ?? zone.split("/").pop()?.replaceAll("_", " ") ?? zone
  );
}

function offsetMinutes(zone: string, at: Date): number | undefined {
  try {
    const name = new Intl.DateTimeFormat("en", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value;
    const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name ?? "");
    if (!match) return undefined;
    if (!match[1]) return 0;
    const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
    return match[1] === "-" ? -minutes : minutes;
  } catch {
    return undefined;
  }
}

function formatOffset(minutes: number): string {
  if (minutes === 0) return "UTC";
  const sign = minutes > 0 ? "+" : "−";
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

/** "UTC+1" for Europe/Rome in winter; empty for a zone the browser lacks. */
export function zoneOffset(zone: string, at = new Date()): string {
  const minutes = offsetMinutes(zone, at);
  return minutes === undefined ? "" : formatOffset(minutes);
}

/**
 * Zones to choose from, west to east, each as "Рим (UTC+1)". Zones already
 * in use are kept even when the list has no city for them.
 */
export function zoneOptions(
  inUse: string[] = [],
  at = new Date(),
): ZoneOption[] {
  const zones = new Set([
    ...Object.keys(ZONE_CITIES),
    ...inUse.filter(Boolean),
  ]);
  const options: ZoneOption[] = [];
  for (const value of zones) {
    const minutes = offsetMinutes(value, at);
    if (minutes === undefined) continue;
    options.push({
      value,
      minutes,
      label: `${zoneCity(value)} (${formatOffset(minutes)})`,
    });
  }
  return options.sort(
    (a, b) => a.minutes - b.minutes || a.label.localeCompare(b.label, "ru"),
  );
}
