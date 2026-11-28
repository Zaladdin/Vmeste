import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSession: vi.fn(),
  client: vi.fn(),
}));
vi.mock("./cloud-client", () => ({ getCloudClient: mocks.client }));
import {
  supabaseSyncRemote,
  SyncConflictError,
  SyncNotReadyError,
} from "./sync-client";

const owner = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.client.mockReturnValue({
    rpc: mocks.rpc,
    auth: { getSession: mocks.getSession },
  });
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: owner } } },
  });
});

describe("sync remote", () => {
  it("pushes with the base revision and returns the new one", async () => {
    mocks.rpc.mockResolvedValue({
      data: { revision: 3, updated_at: "2027-01-01T00:00:00Z" },
      error: null,
    });
    expect(await supabaseSyncRemote(owner).push("t1", { id: "t1" }, 2)).toBe(3);
    expect(mocks.rpc).toHaveBeenCalledWith("push_synced_trip", {
      p_trip_id: "t1",
      p_data: { id: "t1" },
      p_base_revision: 2,
    });
  });
  it("maps a revision mismatch to a conflict", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "SYNC_CONFLICT" },
    });
    await expect(
      supabaseSyncRemote(owner).push("t1", { id: "t1" }, 0),
    ).rejects.toBeInstanceOf(SyncConflictError);
  });
  it("reports a missing migration", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: "PGRST202", message: "missing" },
    });
    await expect(supabaseSyncRemote(owner).list()).rejects.toBeInstanceOf(
      SyncNotReadyError,
    );
  });
  it("refuses to sync after the signed-in account changed", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { user: { id: "someone-else" } } },
    });
    await expect(supabaseSyncRemote(owner).list()).rejects.toThrow(/Вход/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("validates rows from the server", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ trip_id: "" }], error: null });
    await expect(supabaseSyncRemote(owner).list()).rejects.toThrow(
      /неожиданные/,
    );
  });
});
