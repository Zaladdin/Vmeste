import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  accuracyText,
  ageText,
  distanceMeters,
  distanceText,
  groupPoints,
  listPlaces,
} from "./room-locations";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./room-client", async (original) => ({
  ...(await original<typeof import("./room-client")>()),
  roomRpc: rpc,
}));
const { RoomClientError } = await import("./room-client");

const ME = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";
const place = (lat: number, lon: number, accuracy = 5) => ({
  lat,
  lon,
  accuracy,
  measuredAt: 0,
  expiresAt: 0,
});

beforeEach(() => {
  rpc.mockReset();
});

describe("places of a room", () => {
  it("counts ages by the server's clock, not by a wrong phone's", async () => {
    // The server lives five minutes ahead of this device.
    const now = Date.now() + 5 * 60_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    rpc.mockResolvedValue({
      now: iso(now),
      members: [
        {
          user_id: ME,
          owner: true,
          name: null,
          location: {
            lat: 41.9,
            lon: 12.5,
            accuracy: 11,
            measured_at: iso(now - 120_000),
            expires_at: iso(now + 60_000),
          },
        },
        { user_id: FRIEND, owner: false, name: "Анна", location: null },
      ],
    });
    const [me, friend] = await listPlaces(ME, ROOM);
    expect(me.name).toBe("Организатор");
    expect(ageText(me.place!.measuredAt, Date.now())).toBe("2 мин назад");
    expect(me.place!.expiresAt - Date.now()).toBeGreaterThan(55_000);
    expect(friend).toEqual({ userId: FRIEND, name: "Анна" });
  });

  it("refuses broken answers and names the missing migration", async () => {
    rpc.mockResolvedValue({ now: "yesterday", members: [] });
    await expect(listPlaces(ME, ROOM)).rejects.toMatchObject({
      code: "ROOM_INVALID_RESPONSE",
    });
    rpc.mockRejectedValue(new RoomClientError("ROOM_NOT_READY"));
    await expect(listPlaces(ME, ROOM)).rejects.toMatchObject({
      code: "ROOM_LOCATIONS_NOT_READY",
    });
  });
});

describe("words for places", () => {
  it("measures distances, also over the date line", () => {
    // Rome – Milan is about 477 km.
    const km =
      distanceMeters({ lat: 41.9, lon: 12.5 }, { lat: 45.46, lon: 9.19 }) /
      1000;
    expect(km).toBeGreaterThan(470);
    expect(km).toBeLessThan(485);
    expect(
      distanceMeters({ lat: 0, lon: 179.999 }, { lat: 0, lon: -179.999 }),
    ).toBeLessThan(300);
  });
  it("does not pretend to know short distances exactly", () => {
    expect(distanceText(place(0, 0), place(0, 0.0003))).toBe("рядом с вами");
    expect(distanceText(place(0, 0, 400), place(0, 0.005, 400))).toBe(
      "рядом с вами",
    );
    expect(distanceText(place(0, 0), place(0, 0.005))).toBe("560 м от вас");
    expect(distanceText(place(0, 0), place(0, 0.03))).toBe("3,3 км от вас");
  });
  it("tells ages and rough places", () => {
    expect(ageText(0, 59_000)).toBe("только что");
    expect(ageText(0, 14 * 60_000)).toBe("14 мин назад");
    expect(ageText(0, 3 * 3_600_000)).toBe("3 часа назад");
    expect(accuracyText(30)).toBeUndefined();
    expect(accuracyText(430)).toBe("с точностью до 500 м");
    expect(accuracyText(2100)).toBe("с точностью до 3 км");
  });
  it("puts people next to each other under one marker", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 200, y: 0 },
    ];
    expect(groupPoints(points, (point) => point, 40)).toEqual([
      [points[0], points[1]],
      [points[2]],
    ]);
  });
});
