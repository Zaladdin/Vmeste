import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
const { getUser, getClient } = vi.hoisted(() => ({
  getUser: vi.fn(),
  getClient: vi.fn(),
}));
vi.mock("./cloud-client", () => ({
  getCloudClient: getClient,
  AUTH_STORAGE_KEY: "vmeste-cloud-auth",
}));
import {
  checkAppUser,
  forgetVerifiedUser,
  rememberVerifiedUser,
  storedOfflineUser,
} from "./app-access";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
function storeSession(userId: string) {
  localStorage.setItem(
    "vmeste-cloud-auth",
    JSON.stringify({ access_token: "token", user: { id: userId } }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("localStorage", memoryStorage());
  getClient.mockReturnValue({ auth: { getUser } });
});

describe("application access online", () => {
  it("verifies the token remotely, accepts the same user and remembers it", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    await expect(checkAppUser("token", "owner", true)).resolves.toBe(
      "verified",
    );
    expect(getUser).toHaveBeenCalledWith("token");
    storeSession("owner");
    expect(storedOfflineUser()).toBe("owner");
  });
  it.each([
    { data: { user: null }, error: null },
    { data: { user: { id: "other" } }, error: null },
    { data: { user: { id: "owner" } }, error: new Error("expired") },
  ])("rejects an invalid or mismatched session", async (response) => {
    rememberVerifiedUser("owner");
    getUser.mockResolvedValue(response);
    await expect(checkAppUser("token", "owner", true)).rejects.toThrow(
      /подтвердить вход/,
    );
    storeSession("owner");
    expect(storedOfflineUser()).toBeNull();
  });
  it("does not allow access without configured authentication", async () => {
    getClient.mockReturnValue(null);
    await expect(checkAppUser("token", "owner", true)).rejects.toThrow(
      /не настроен/,
    );
  });
});

describe("application access without network", () => {
  it("opens local data offline for a user verified on this device before", async () => {
    rememberVerifiedUser("owner");
    await expect(checkAppUser("token", "owner", false)).resolves.toBe(
      "offline",
    );
    expect(getUser).not.toHaveBeenCalled();
  });
  it("falls back to offline when the auth server is unreachable", async () => {
    rememberVerifiedUser("owner");
    getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    });
    await expect(checkAppUser("token", "owner", true)).resolves.toBe("offline");
  });
  it("treats a thrown request failure as unreachable", async () => {
    rememberVerifiedUser("owner");
    getUser.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(checkAppUser("token", "owner", true)).resolves.toBe("offline");
  });
  it("requires internet for the first sign-in on this device", async () => {
    getUser.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(checkAppUser("token", "owner", true)).rejects.toThrow(
      /интернет/,
    );
    await expect(checkAppUser("token", "owner", false)).rejects.toThrow(
      /интернет/,
    );
  });
  it("does not reuse another account's verification offline", async () => {
    rememberVerifiedUser("someone-else");
    await expect(checkAppUser("token", "owner", false)).rejects.toThrow(
      /интернет/,
    );
  });
});

describe("stored offline user", () => {
  it("needs both a remembered verification and a saved session of the same user", () => {
    expect(storedOfflineUser()).toBeNull();
    rememberVerifiedUser("owner");
    expect(storedOfflineUser()).toBeNull();
    storeSession("other");
    expect(storedOfflineUser()).toBeNull();
    storeSession("owner");
    expect(storedOfflineUser()).toBe("owner");
    forgetVerifiedUser();
    expect(storedOfflineUser()).toBeNull();
  });
  it("ignores a corrupted saved session and unavailable storage", () => {
    rememberVerifiedUser("owner");
    localStorage.setItem("vmeste-cloud-auth", "{not json");
    expect(storedOfflineUser()).toBeNull();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(storedOfflineUser()).toBeNull();
    expect(() => rememberVerifiedUser("owner")).not.toThrow();
  });
});
