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
  accessBeforeCheck,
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

describe("opening local data before the check finishes", () => {
  const plain = { hash: "", search: "" };
  it("opens the remembered account at once while the session is restored", () => {
    rememberVerifiedUser("owner");
    storeSession("owner");
    expect(accessBeforeCheck(true, null, null, plain)).toEqual({
      userId: "owner",
      mode: "checking",
    });
  });
  it("stays open when the network fails and the session is kept", () => {
    rememberVerifiedUser("owner");
    storeSession("owner");
    expect(accessBeforeCheck(false, null, null, plain)).toEqual({
      userId: "owner",
      mode: "offline",
    });
  });
  it("closes after a sign-out, which removes the saved session", () => {
    rememberVerifiedUser("owner");
    expect(
      accessBeforeCheck(
        false,
        null,
        { userId: "owner", mode: "verified" },
        plain,
      ),
    ).toBeNull();
  });
  it("keeps the open account during a recheck, never another one's", () => {
    const open = { userId: "owner", mode: "offline" as const };
    expect(accessBeforeCheck(false, "owner", open, plain)).toBe(open);
    expect(accessBeforeCheck(false, "other", open, plain)).toBeNull();
  });
  it("waits for the check when the page was opened from a sign-in link", () => {
    rememberVerifiedUser("owner");
    storeSession("owner");
    for (const link of [
      { hash: "#access_token=a&type=recovery", search: "" },
      { hash: "", search: "?code=abc" },
    ])
      expect(accessBeforeCheck(true, null, null, link)).toBeNull();
  });
});

describe("temporary server answers", () => {
  it.each([429, 500])(
    "keeps local data open after status %i",
    async (status) => {
      rememberVerifiedUser("owner");
      getUser.mockResolvedValue({
        data: { user: null },
        error: Object.assign(new Error("busy"), { status }),
      });
      await expect(checkAppUser("token", "owner", true)).resolves.toBe(
        "offline",
      );
    },
  );
  it("closes when the server rejects the session", async () => {
    rememberVerifiedUser("owner");
    getUser.mockResolvedValue({
      data: { user: null },
      error: Object.assign(new Error("bad jwt"), { status: 403 }),
    });
    await expect(checkAppUser("token", "owner", true)).rejects.toThrow(
      /подтвердить вход/,
    );
  });
});
