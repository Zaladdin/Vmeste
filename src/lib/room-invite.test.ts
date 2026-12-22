import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleTrip } from "./model";
import type * as RoomClient from "./room-client";

const rooms = vi.hoisted(() => ({
  joinRoom: vi.fn(),
  listRooms: vi.fn(),
  readRoom: vi.fn(),
}));
vi.mock("./room-client", async (original) => ({
  ...(await original<typeof RoomClient>()),
  ...rooms,
}));
import { RoomClientError } from "./room-client";
import { copyTripId } from "./shared-plan";
import {
  findTripRoom,
  forgetInvite,
  inviteCodeFrom,
  inviteLink,
  rememberInvite,
  workingInvite,
} from "./room-invite";
import {
  accountInvite,
  answerInvite,
  BROKEN_INVITE,
  hideInvite,
  pendingInvite,
  subscribeInvite,
  takeInviteFromAddress,
} from "./pending-invite";

const user = "11111111-1111-4111-8111-111111111111";
const friend = "22222222-2222-4222-8222-222222222222";
const roomId = "33333333-3333-4333-8333-333333333333";
const code = "0123456789abcdef0123456789abcdef";
const page = {
  origin: "https://zaladdin.github.io",
  pathname: "/Vmeste/",
  search: "",
  hash: "",
};
let store: Map<string, string>;
const replaceState = vi.fn();

function openAddress(hash: string) {
  vi.stubGlobal("location", { ...page, hash });
}
beforeEach(() => {
  vi.resetAllMocks();
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("history", { state: { kept: true }, replaceState });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  openAddress("");
  takeInviteFromAddress();
  hideInvite();
  hideInvite();
});
afterEach(() => vi.unstubAllGlobals());

describe("invite link", () => {
  it("keeps the code after the hash, where the server never sees it", () => {
    expect(inviteLink(code)).toBe(
      `https://zaladdin.github.io/Vmeste/#join=${code}`,
    );
  });
  it.each([
    code,
    ` ${code.slice(0, 16).toUpperCase()}-${code.slice(16)} `,
    `https://zaladdin.github.io/Vmeste/#join=${code}`,
    `Поехали вместе: https://zaladdin.github.io/Vmeste/#join=${code} жду!`,
  ])("finds the code in %s", (text) => {
    expect(inviteCodeFrom(text)).toBe(code);
  });
  it.each(["", "привет", code.slice(1), `${code}0`, `#join=${code.slice(4)}`])(
    "refuses %s",
    (text) => {
      expect(inviteCodeFrom(text)).toBeNull();
    },
  );
});

describe("the organizer's remembered link", () => {
  it("is offered again while the server accepts it", async () => {
    rememberInvite(user, roomId, code);
    rooms.joinRoom.mockResolvedValue({ id: roomId });
    expect(await workingInvite(user, roomId)).toBe(code);
    expect(await workingInvite(friend, roomId)).toBeNull();
  });
  it("is dropped once it was replaced elsewhere", async () => {
    rememberInvite(user, roomId, code);
    rooms.joinRoom.mockRejectedValueOnce(
      new RoomClientError("ROOM_INVALID_CODE"),
    );
    expect(await workingInvite(user, roomId)).toBeNull();
    expect(await workingInvite(user, roomId)).toBeNull();
    expect(rooms.joinRoom).toHaveBeenCalledTimes(1);
  });
  it("is kept through a network failure", async () => {
    rememberInvite(user, roomId, code);
    rooms.joinRoom.mockRejectedValueOnce(
      new RoomClientError("ROOM_UNAVAILABLE"),
    );
    await expect(workingInvite(user, roomId)).rejects.toThrow(/связаться/);
    rooms.joinRoom.mockResolvedValue({ id: roomId });
    expect(await workingInvite(user, roomId)).toBe(code);
  });
  it("can be forgotten", async () => {
    rememberInvite(user, roomId, code);
    forgetInvite(user, roomId);
    expect(await workingInvite(user, roomId)).toBeNull();
  });
});

describe("room of a trip", () => {
  const own = { id: roomId, owner_id: user, members: [1] };
  const foreign = { id: friend, owner_id: friend, members: [1] };
  it("is the account's own room with the same trip", async () => {
    const room = { ...own, trip: sampleTrip };
    rooms.listRooms.mockResolvedValue([foreign, own]);
    rooms.readRoom.mockResolvedValue(room);
    expect(await findTripRoom(user, sampleTrip.id)).toBe(room);
    expect(rooms.readRoom).toHaveBeenCalledTimes(1);
    expect(await findTripRoom(user, "another")).toBeNull();
  });
  it("is the group's room for a copied plan", async () => {
    rooms.listRooms.mockResolvedValue([foreign, own]);
    rooms.readRoom.mockResolvedValue({ ...foreign, trip: sampleTrip });
    await findTripRoom(user, "copy", [foreign.id]);
    expect(rooms.readRoom).toHaveBeenCalledExactlyOnceWith(user, foreign.id);
  });
  it("recognises a copy that came to another device by sync", async () => {
    const room = { ...foreign, trip: sampleTrip };
    rooms.listRooms.mockResolvedValue([foreign, own]);
    rooms.readRoom.mockResolvedValue(room);
    const copyId = await copyTripId(user, foreign.id);
    expect(await findTripRoom(user, copyId)).toBe(room);
    expect(rooms.readRoom).toHaveBeenCalledTimes(1);
  });
  it("stays the same when the trip has two rooms", async () => {
    const second = { ...own, id: "another-room", members: [1, 2] };
    const full = [own, second].map((room) => ({ ...room, trip: sampleTrip }));
    rooms.readRoom.mockImplementation(async (_user: string, id: string) =>
      full.find((room) => room.id === id),
    );
    for (const list of [
      [own, second],
      [second, own],
    ]) {
      rooms.listRooms.mockResolvedValue(list);
      expect((await findTripRoom(user, sampleTrip.id))?.id).toBe(second.id);
    }
    rememberInvite(user, own.id, code);
    expect((await findTripRoom(user, sampleTrip.id))?.id).toBe(own.id);
  });
  it("survives an unrelated failure but never guesses 'not shared'", async () => {
    const broken = { ...own, id: "broken-room" };
    rooms.listRooms.mockResolvedValue([broken, own]);
    rooms.readRoom.mockImplementation(async (_user: string, id: string) => {
      if (id === broken.id) throw new RoomClientError("ROOM_UNAVAILABLE");
      return { ...own, trip: sampleTrip };
    });
    expect((await findTripRoom(user, sampleTrip.id))?.id).toBe(own.id);
    await expect(findTripRoom(user, "another")).rejects.toThrow(/связаться/);
  });
});

describe("an opened invite", () => {
  it("leaves the address bar and waits for sign-in", () => {
    openAddress(`#join=${code}`);
    takeInviteFromAddress();
    expect(pendingInvite()).toBe(code);
    expect(replaceState).toHaveBeenCalledWith({ kept: true }, "", "/Vmeste/");
    openAddress("");
    takeInviteFromAddress();
    expect(pendingInvite()).toBe(code);
  });
  it("expires after a week and can be answered", () => {
    openAddress(`#join=${code}`);
    takeInviteFromAddress(1_000);
    answerInvite(code);
    hideInvite();
    openAddress("");
    takeInviteFromAddress(1_000);
    expect(pendingInvite()).toBeNull();
    store.set("vmeste-pending-invite", `${code}|1000`);
    openAddress("");
    takeInviteFromAddress(1_000 + 8 * 86_400_000);
    expect(pendingInvite()).toBeNull();
    takeInviteFromAddress(2_000);
    expect(pendingInvite()).toBe(code);
  });
  it("says when the link was cut off", () => {
    openAddress(`#join=${code.slice(5)}`);
    takeInviteFromAddress();
    expect(pendingInvite()).toBe(BROKEN_INVITE);
  });
  it("does not lose a waiting invite over another link", () => {
    openAddress(`#join=${code}`);
    takeInviteFromAddress();
    hideInvite();
    expect(pendingInvite()).toBeNull();
    openAddress("#join=cut");
    takeInviteFromAddress();
    hideInvite();
    expect(pendingInvite()).toBe(code);
    answerInvite("f".repeat(32));
    openAddress("");
    takeInviteFromAddress();
    expect(pendingInvite()).toBe(code);
  });
  it("does not touch sign-in links", () => {
    openAddress("#access_token=abc&type=recovery");
    takeInviteFromAddress();
    expect(pendingInvite()).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });
  it("tells every subscriber and stops on unsubscribe", () => {
    const listener = vi.fn();
    const stop = subscribeInvite(listener);
    openAddress(`#join=${code}`);
    takeInviteFromAddress();
    const calls = listener.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    stop();
    hideInvite();
    expect(listener).toHaveBeenCalledTimes(calls);
  });
  it("comes back with an account confirmed in another browser", () => {
    expect(accountInvite({ vmeste_invite: code })).toBe(code);
    expect(accountInvite({ vmeste_invite: 5 })).toBeNull();
    expect(accountInvite(undefined)).toBeNull();
    answerInvite(code);
    answerInvite("f".repeat(32));
    expect(accountInvite({ vmeste_invite: code })).toBeNull();
  });
});
