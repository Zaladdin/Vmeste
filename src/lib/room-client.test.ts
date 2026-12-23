import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleTrip } from "./model";

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  header: vi.fn(),
}));
vi.mock("./cloud-client", () => ({ getCloudClient: mocks.client }));
import {
  createRoom,
  deleteRoom,
  joinRoom,
  leaveRoom,
  linkRoomPerson,
  listRooms,
  publishRoom,
  readRoom,
  removeRoomMember,
  roomCapabilities,
  rotateRoomInvite,
  roomAccessLost,
  RoomClientError,
  claimRoomPerson,
  resolveRoomClaim,
  addRoomFile,
  canManageRoom,
  readRoomLog,
  removeRoomFile,
  roomFileLink,
  roomRole,
  setRoomMemberRole,
  samePlan,
  setRoomDisplayName,
} from "./room-client";

const owner = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";
const roomId = "33333333-3333-4333-8333-333333333333";
const code = "a".repeat(32);
const stamp = "2026-10-28T12:00:00Z";
function room() {
  return {
    id: roomId,
    owner_id: owner,
    trip: structuredClone(sampleTrip),
    revision: 1,
    updated_at: stamp,
    members: [
      { user_id: owner, joined_at: stamp },
      { user_id: member, joined_at: stamp },
    ],
    links: [] as { person_id: string; user_id: string }[],
  };
}
function respond(data: unknown, error: unknown = null) {
  mocks.header.mockResolvedValue({ data, error });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({
    data: { session: { access_token: "verified-owner-token" } },
    error: null,
  });
  mocks.getUser.mockResolvedValue({
    data: { user: { id: owner } },
    error: null,
  });
  mocks.rpc.mockReturnValue({ setHeader: mocks.header });
  mocks.client.mockReturnValue({
    auth: { getSession: mocks.getSession, getUser: mocks.getUser },
    rpc: mocks.rpc,
  });
  respond(room());
});

describe("authenticated room client", () => {
  it("verifies identity and pins every RPC to the verified bearer token", async () => {
    expect(await readRoom(owner, roomId)).toEqual(room());
    expect(mocks.getUser).toHaveBeenCalledWith("verified-owner-token");
    expect(mocks.header).toHaveBeenCalledWith(
      "Authorization",
      "Bearer verified-owner-token",
    );
    expect(mocks.rpc).toHaveBeenCalledWith("read_trip_room", {
      p_room_id: roomId,
    });
  });
  it("does not call RPC for a changed account", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: member } },
      error: null,
    });
    await expect(createRoom(owner, sampleTrip)).rejects.toThrow(/аккаунт/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("rejects missing or rejected authentication without an RPC", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    await expect(listRooms(owner)).rejects.toThrow(/аккаунт/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("creates only a validated trip snapshot and requires the returned owner", async () => {
    respond({ room: room(), invite_code: code });
    expect((await createRoom(owner, sampleTrip)).invite_code).toBe(code);
    expect(mocks.rpc).toHaveBeenCalledWith("create_trip_room", {
      p_trip: sampleTrip,
    });
    respond({ room: { ...room(), owner_id: member }, invite_code: code });
    await expect(createRoom(owner, sampleTrip)).rejects.toThrow(/ответ/);
  });
  it("never sends original file data or extra fields as a shared plan", async () => {
    await expect(
      createRoom(owner, {
        ...sampleTrip,
        documents: [{ blob: "private" }],
      } as typeof sampleTrip),
    ).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("normalizes a formatted invitation and rejects invalid codes before sending", async () => {
    await joinRoom(owner, "AAAA AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA");
    expect(mocks.rpc).toHaveBeenCalledWith("join_trip_room", {
      p_invite_code: code,
    });
    mocks.rpc.mockClear();
    await expect(joinRoom(owner, "1234")).rejects.toThrow(/код/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("rejects room responses that omit the caller or owner membership", async () => {
    respond({ ...room(), members: [{ user_id: member, joined_at: stamp }] });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
    respond({ ...room(), owner_id: "44444444-4444-4444-8444-444444444444" });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
  });
  it("rejects another room and malformed, duplicate or dangling people links", async () => {
    respond({ ...room(), id: crypto.randomUUID() });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
    for (const links of [
      [{ person_id: "missing", user_id: owner }],
      [{ person_id: sampleTrip.members[0].id, user_id: crypto.randomUUID() }],
      [
        { person_id: sampleTrip.members[0].id, user_id: owner },
        { person_id: sampleTrip.members[0].id, user_id: member },
      ],
      [
        { person_id: sampleTrip.members[0].id, user_id: owner },
        { person_id: sampleTrip.members[1].id, user_id: owner },
      ],
    ]) {
      respond({ ...room(), links });
      await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
    }
  });
  it("checks capability and rejects an unknown backend version", async () => {
    respond({ version: 1 });
    expect(await roomCapabilities(owner)).toBe(true);
    respond({ version: 2 });
    await expect(roomCapabilities(owner)).rejects.toThrow(/подключены/);
  });
  it("validates summaries and duplicate room IDs", async () => {
    const summary = {
      id: roomId,
      owner_id: owner,
      title: "Trip room",
      revision: 1,
      updated_at: stamp,
    };
    respond([summary]);
    expect(await listRooms(owner)).toEqual([summary]);
    respond([summary, summary]);
    await expect(listRooms(owner)).rejects.toThrow(/ответ/);
  });
  it("passes revision and explicit member identity for owner publication and linking", async () => {
    await publishRoom(owner, roomId, sampleTrip, 3);
    expect(mocks.rpc).toHaveBeenLastCalledWith("publish_trip_room", {
      p_room_id: roomId,
      p_trip: sampleTrip,
      p_expected_revision: 3,
    });
    await linkRoomPerson(owner, roomId, sampleTrip.members[0].id, member, 4);
    expect(mocks.rpc).toHaveBeenLastCalledWith("link_trip_room_person", {
      p_room_id: roomId,
      p_person_id: sampleTrip.members[0].id,
      p_user_id: member,
      p_expected_revision: 4,
    });
    await linkRoomPerson(owner, roomId, sampleTrip.members[0].id, null, 5);
    expect(mocks.rpc).toHaveBeenLastCalledWith("link_trip_room_person", {
      p_room_id: roomId,
      p_person_id: sampleTrip.members[0].id,
      p_user_id: null,
      p_expected_revision: 5,
    });
  });
  it("never exposes raw SQL or SDK errors", async () => {
    respond(null, { code: "P0001", message: "ROOM_CONFLICT" });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/изменилась/);
    respond(null, { code: "XX000", message: "password=private SQL internals" });
    await expect(readRoom(owner, roomId)).rejects.toThrow(
      /^Не удалось связаться/,
    );
    respond(null, { code: "PGRST202", message: "secret schema detail" });
    await expect(roomCapabilities(owner)).rejects.toThrow(
      /Комнаты ещё не подключены/,
    );
  });
  it("maps removed access to a stable safe error code", async () => {
    respond(null, { code: "P0001", message: "ROOM_FORBIDDEN" });
    await expect(readRoom(owner, roomId)).rejects.toMatchObject({
      code: "ROOM_FORBIDDEN",
    });
  });
  it("uses the bounded RPCs for invitations and membership removal", async () => {
    respond({ invite_code: code });
    expect(await rotateRoomInvite(owner, roomId)).toEqual({
      invite_code: code,
    });
    respond(room());
    await removeRoomMember(owner, roomId, member);
    expect(mocks.rpc).toHaveBeenLastCalledWith("remove_trip_room_member", {
      p_room_id: roomId,
      p_user_id: member,
    });
    respond(null);
    await leaveRoom(owner, roomId);
    expect(mocks.rpc).toHaveBeenLastCalledWith("leave_trip_room", {
      p_room_id: roomId,
    });
    await deleteRoom(owner, roomId);
    expect(mocks.rpc).toHaveBeenLastCalledWith("delete_trip_room", {
      p_room_id: roomId,
    });
  });
});

describe("room plan sharing details", () => {
  it("does not send the local save counter in a shared snapshot", async () => {
    respond({ room: room(), invite_code: code });
    await createRoom(owner, { ...sampleTrip, revision: 7 });
    const sent = mocks.rpc.mock.calls[0][1].p_trip;
    expect(sent).not.toHaveProperty("revision");
  });
  it("keeps expenses out of the shared plan", async () => {
    respond({ room: room(), invite_code: code });
    await createRoom(owner, {
      ...sampleTrip,
      expenses: [
        {
          id: "e1",
          title: "Такси",
          amount: 100,
          currency: "EUR",
          paidBy: sampleTrip.members[0].id,
          splitAmong: [sampleTrip.members[0].id],
          date: sampleTrip.startDate,
        },
      ],
    });
    expect(mocks.rpc.mock.calls[0][1].p_trip).not.toHaveProperty("expenses");
  });
  it("compares plans independent of key order and the local counter", () => {
    const shared = JSON.parse(JSON.stringify(sampleTrip));
    const reordered = Object.fromEntries(
      Object.entries(shared).reverse(),
    ) as typeof sampleTrip;
    expect(samePlan({ ...sampleTrip, revision: 3 }, reordered)).toBe(true);
    expect(samePlan({ ...sampleTrip, title: "Другое" }, shared)).toBe(false);
  });
  it("accepts member display names and sets the caller's own name", async () => {
    const named = room();
    named.members[1] = { ...named.members[1], display_name: "Анна" } as never;
    respond(named);
    const result = await setRoomDisplayName(owner, roomId, "  Анна ");
    expect(mocks.rpc).toHaveBeenCalledWith("set_trip_room_display_name", {
      p_room_id: roomId,
      p_name: "Анна",
    });
    expect(result.members[1].display_name).toBe("Анна");
    await expect(
      setRoomDisplayName(owner, roomId, "x".repeat(61)),
    ).rejects.toThrow(RoomClientError);
  });
  it("explains a missing names migration", async () => {
    respond(null, { code: "PGRST202", message: "missing" });
    await expect(setRoomDisplayName(owner, roomId, "Анна")).rejects.toThrow(
      /room_member_names/,
    );
  });
  it("treats only lost access, not network errors, as closing the room", () => {
    expect(roomAccessLost(new RoomClientError("ROOM_FORBIDDEN"))).toBe(true);
    expect(roomAccessLost(new RoomClientError("ROOM_UNAVAILABLE"))).toBe(false);
    expect(roomAccessLost(new Error("offline"))).toBe(false);
  });
});

describe("room claims", () => {
  const claim = (user_id: string) => ({
    person_id: sampleTrip.members[0].id,
    user_id,
    created_at: stamp,
  });
  it("sends a claim and its withdrawal through the bounded RPC", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: member } },
      error: null,
    });
    respond({ ...room(), claims: [claim(member)] });
    await claimRoomPerson(member, roomId, sampleTrip.members[0].id);
    expect(mocks.rpc).toHaveBeenCalledWith("claim_trip_room_person", {
      p_room_id: roomId,
      p_person_id: sampleTrip.members[0].id,
    });
    respond({ ...room(), claims: [] });
    await claimRoomPerson(member, roomId, null);
    expect(mocks.rpc).toHaveBeenLastCalledWith("claim_trip_room_person", {
      p_room_id: roomId,
      p_person_id: null,
    });
  });
  it("rejects another member's claim shown to a non-owner and dangling claims", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: member } },
      error: null,
    });
    respond({ ...room(), claims: [claim(owner)] });
    await expect(readRoom(member, roomId)).rejects.toThrow(/ответ/);
    mocks.getUser.mockResolvedValue({
      data: { user: { id: owner } },
      error: null,
    });
    respond({
      ...room(),
      claims: [{ ...claim(member), person_id: "missing" }],
    });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
    respond({ ...room(), claims: [claim(crypto.randomUUID())] });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
  });
  it("lets the owner resolve a claim with the expected revision", async () => {
    respond({ ...room(), claims: [] });
    await resolveRoomClaim(owner, roomId, member, true, 1);
    expect(mocks.rpc).toHaveBeenCalledWith("resolve_trip_room_claim", {
      p_room_id: roomId,
      p_user_id: member,
      p_accept: true,
      p_expected_revision: 1,
    });
  });
});

describe("room roles, log and files", () => {
  const storage = {
    upload: vi.fn(),
    remove: vi.fn(),
    createSignedUrl: vi.fn(),
  };
  const fileId = "55555555-5555-4555-8555-555555555555";
  const stored = {
    id: fileId,
    path: `${roomId}/${fileId}`,
    name: "Booking.pdf",
    size: 2048,
    mime: "application/pdf" as const,
    uploaded_by: member,
    created_at: stamp,
  };
  const asMember = () =>
    mocks.getUser.mockResolvedValue({
      data: { user: { id: member } },
      error: null,
    });
  const adminRoom = (files: unknown[] = []) => ({
    ...room(),
    members: [
      { user_id: owner, joined_at: stamp, role: "owner" as const },
      { user_id: member, joined_at: stamp, role: "admin" as const },
    ],
    files,
  });
  beforeEach(() => {
    mocks.client.mockReturnValue({
      auth: { getSession: mocks.getSession, getUser: mocks.getUser },
      rpc: mocks.rpc,
      storage: { from: () => storage },
    });
  });

  it("tells roles apart, with readers by default before the migration", () => {
    const value = adminRoom();
    expect(roomRole(value, owner)).toBe("owner");
    expect(roomRole(value, member)).toBe("admin");
    expect(canManageRoom(room(), member)).toBe(false);
    expect(roomRole(room(), crypto.randomUUID())).toBeNull();
  });
  it("lets an admin link people and see others' claims", async () => {
    asMember();
    respond({
      ...adminRoom(),
      claims: [
        {
          person_id: sampleTrip.members[0].id,
          user_id: owner,
          created_at: stamp,
        },
      ],
    });
    expect((await readRoom(member, roomId)).claims).toHaveLength(1);
    respond({
      ...adminRoom(),
      links: [{ person_id: sampleTrip.members[0].id, user_id: member }],
    });
    await linkRoomPerson(member, roomId, sampleTrip.members[0].id, member, 1);
  });
  it("rejects a forged owner role or a file outside the room", async () => {
    respond({
      ...room(),
      members: [
        { user_id: owner, joined_at: stamp, role: "owner" },
        { user_id: member, joined_at: stamp, role: "owner" },
      ],
    });
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
    respond(adminRoom([{ ...stored, path: `other/${fileId}` }]));
    await expect(readRoom(owner, roomId)).rejects.toThrow(/ответ/);
  });
  it("sends role changes and reads the log", async () => {
    respond(adminRoom());
    await setRoomMemberRole(owner, roomId, member, "admin", 4);
    expect(mocks.rpc).toHaveBeenCalledWith("set_trip_room_member_role", {
      p_room_id: roomId,
      p_user_id: member,
      p_role: "admin",
      p_expected_revision: 4,
    });
    respond([
      {
        id: 2,
        actor: owner,
        action: "role_changed",
        subject: member,
        person_id: null,
        details: { role: "admin" },
        created_at: stamp,
      },
    ]);
    expect((await readRoomLog(owner, roomId))[0].action).toBe("role_changed");
    respond([{ id: 1, action: "drop_table" }]);
    await expect(readRoomLog(owner, roomId)).rejects.toThrow(/ответ/);
  });
  it("explains a missing roles migration", async () => {
    respond(null, { code: "PGRST202" });
    await expect(readRoomLog(owner, roomId)).rejects.toThrow(
      /room_roles_audit/,
    );
  });
  it("registers a file, uploads it to its path and undoes a failed upload", async () => {
    asMember();
    const file = new File(["%PDF"], "Booking.pdf", { type: "application/pdf" });
    respond(adminRoom([{ ...stored, size: file.size }]));
    storage.upload.mockResolvedValue({ data: {}, error: null });
    await addRoomFile(member, roomId, file);
    expect(storage.upload).toHaveBeenCalledWith(stored.path, file, {
      contentType: "application/pdf",
      upsert: false,
    });
    storage.upload.mockResolvedValue({
      data: null,
      error: { message: "denied" },
    });
    await expect(addRoomFile(member, roomId, file)).rejects.toThrow(
      /передать файл/,
    );
    expect(mocks.rpc).toHaveBeenLastCalledWith("remove_trip_room_file", {
      p_room_id: roomId,
      p_file_id: fileId,
    });
  });
  it("refuses other file types before any request", async () => {
    const exe = new File(["MZ"], "setup.exe", {
      type: "application/x-msdownload",
    });
    await expect(addRoomFile(owner, roomId, exe)).rejects.toThrow(/PDF/);
    const sneaky = new File(["%PDF"], "../a.pdf", { type: "application/pdf" });
    await expect(addRoomFile(owner, roomId, sneaky)).rejects.toThrow(/PDF/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("removes the object before the record and signs short links", async () => {
    storage.remove.mockResolvedValue({ data: [], error: null });
    respond(adminRoom());
    await removeRoomFile(owner, roomId, stored);
    expect(storage.remove).toHaveBeenCalledWith([stored.path]);
    storage.createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://example.test/signed" },
      error: null,
    });
    expect(await roomFileLink(owner, roomId, stored)).toBe(
      "https://example.test/signed",
    );
    expect(storage.createSignedUrl).toHaveBeenCalledWith(stored.path, 60, {
      download: "Booking.pdf",
    });
    await expect(
      roomFileLink(owner, roomId, { ...stored, path: "x/y" }),
    ).rejects.toThrow(/PDF/);
  });
});

describe("prices in the shared plan", () => {
  const priced = {
    ...sampleTrip,
    events: sampleTrip.events.map((event) => ({
      ...event,
      price: { amount: 100, currency: "EUR" },
    })),
  };
  it("are sent with the plan", async () => {
    respond({ ...room(), trip: priced });
    const published = await publishRoom(owner, roomId, priced, 3);
    expect(mocks.rpc.mock.calls[0][1].p_trip.events[0].price.amount).toBe(100);
    expect(published.trip.events[0].price?.currency).toBe("EUR");
  });
  it("name the missing migration only when the plan has prices", async () => {
    respond(null, { code: "P0001", message: "ROOM_INVALID_TRIP" });
    await expect(publishRoom(owner, roomId, priced, 3)).rejects.toMatchObject({
      code: "ROOM_PRICES_NOT_READY",
    });
    await expect(createRoom(owner, priced)).rejects.toMatchObject({
      code: "ROOM_PRICES_NOT_READY",
    });
    await expect(createRoom(owner, sampleTrip)).rejects.toMatchObject({
      code: "ROOM_INVALID_TRIP",
    });
  });
});
