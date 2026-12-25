import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SharingSession } from "@/lib/location-sharing";
import type { Locations } from "./use-locations";
import { endText, SharingNotice, Where } from "./where";

const ME = "11111111-1111-4111-8111-111111111111";
const ANNA = "22222222-2222-4222-8222-222222222222";
const LEV = "33333333-3333-4333-8333-333333333333";
const noop = async () => undefined;
const place = (lat: number, minutesAgo = 0, left = 60) => ({
  lat,
  lon: 12.5,
  accuracy: 10,
  measuredAt: Date.now() - minutesAgo * 60_000,
  expiresAt: Date.now() + left * 60_000,
});
const session: SharingSession = {
  roomId: LEV,
  tripId: "trip",
  tripTitle: "Рим",
  session: LEV,
  expiresAt: Date.now() + 3_600_000,
  phase: "on",
  startedAt: Date.now(),
};
const shown = (locations: Partial<Locations>) =>
  renderToStaticMarkup(
    <Where
      tripId="trip"
      tripTitle="Рим"
      userId={ME}
      onInvite={() => undefined}
      locations={{
        status: "ready",
        places: [],
        canShare: true,
        session: undefined,
        starting: false,
        needsTap: false,
        error: "",
        start: noop,
        refresh: noop,
        stop: noop,
        ...locations,
      }}
    />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("who is where", () => {
  it("shows places with their age and who keeps theirs private", () => {
    const text = shown({
      session,
      places: [
        { userId: ANNA, name: "Анна", place: place(41.95, 20) },
        { userId: LEV, name: "Лев" },
        { userId: ME, name: "Ира", place: place(41.9) },
      ],
    });
    expect(text).toMatch(/Ира \(вы\)\s+только что/);
    expect(text).toMatch(
      /Анна\s+20 мин назад · 5,6 км от вас · могло измениться/,
    );
    expect(text).toMatch(/Лев\s+Не показывает место/);
    expect(text).toContain("Больше не показывать");
    expect(text).not.toContain("Показать, где я");
  });
  it("hides a place whose time has run out while offline", () => {
    const text = shown({
      status: "offline",
      places: [{ userId: ANNA, name: "Анна", place: place(41.9, 60, -1) }],
    });
    expect(text).toContain("Не показывает место");
    expect(text).toContain("Нет связи");
  });
  it("offers to show the own place and says who sees it", () => {
    const text = shown({ places: [{ userId: ME, name: "Ира" }] });
    expect(text).toContain("Показать, где я");
    expect(text).toContain("только те, кто вошёл в эту поездку");
    expect(text).toContain("Вас не видно");
    expect(text).toContain("Пригласить");
  });
  it("warns about another trip, another device and an unfinished stop", () => {
    expect(
      shown({ session: { ...session, tripId: "other", tripTitle: "Баку" } }),
    ).toContain("видно в поездке «Баку»");
    expect(
      shown({ places: [{ userId: ME, name: "Ира", place: place(41.9) }] }),
    ).toContain("другое ваше устройство");
    expect(shown({ session: { ...session, phase: "stopping" } })).toContain(
      "больше не отправляется",
    );
  });
  it("explains a trip without friends and a missing migration", () => {
    expect(shown({ status: "none" })).toContain("Сначала пригласите");
    expect(shown({ status: "not-ready" })).toContain("room_locations");
  });
  it("reminds on other screens only while the place is shown", () => {
    const notice = (value?: SharingSession) =>
      renderToStaticMarkup(
        <SharingNotice session={value} onOpen={noop} onStop={noop} />,
      );
    expect(notice(session)).toContain("Друзья видят, где вы");
    expect(notice({ ...session, phase: "starting" })).toContain("уже могут");
    expect(notice()).toBe("");
    expect(notice({ ...session, phase: "stopping" })).toBe("");
  });
  it("names the day when the end is not today", () => {
    const noon = new Date(2026, 11, 25, 12).getTime();
    expect(endText(noon + 3_600_000, noon)).toBe("13:00");
    expect(endText(noon + 86_400_000, noon)).toBe("12:00, 26 декабря");
  });
});
