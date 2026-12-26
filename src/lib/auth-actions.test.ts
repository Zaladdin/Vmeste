import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  authErrorText,
  googleEnabled,
  isRecoveryLink,
  requestPasswordReset,
  returnErrorText,
  setNewPassword,
  signInWithService,
} from "./auth-actions";

const auth = {
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  signInWithOAuth: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("location", {
    origin: "https://zaladdin.github.io",
    pathname: "/Vmeste/",
  });
});

describe("password reset", () => {
  it("sends the email back to this page", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    await requestPasswordReset(auth as never, "  anna@example.com ");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(
      "anna@example.com",
      { redirectTo: "https://zaladdin.github.io/Vmeste/" },
    );
  });
  it("does not reveal whether the address has an account", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      error: { code: "user_not_found" },
    });
    await expect(
      requestPasswordReset(auth as never, "x@example.com"),
    ).resolves.toBeUndefined();
  });
  it("explains a mail limit", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      error: { code: "over_email_send_rate_limit" },
    });
    await expect(
      requestPasswordReset(auth as never, "x@example.com"),
    ).rejects.toThrow(/лимит писем/);
  });
});

describe("new password", () => {
  it("checks length and repetition before calling Supabase", async () => {
    await expect(
      setNewPassword(auth as never, "short", "short"),
    ).rejects.toThrow(/не короче 8/);
    await expect(
      setNewPassword(auth as never, "long-enough-1", "long-enough-2"),
    ).rejects.toThrow(/не совпадают/);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });
  it("saves a valid password", async () => {
    auth.updateUser.mockResolvedValue({ error: null });
    await setNewPassword(auth as never, "long-enough", "long-enough");
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "long-enough" });
  });
  it("explains an expired link", async () => {
    auth.updateUser.mockResolvedValue({ error: { code: "session_not_found" } });
    await expect(
      setNewPassword(auth as never, "long-enough", "long-enough"),
    ).rejects.toThrow(/Ссылка устарела/);
  });
});

describe("sign-in through a service", () => {
  it.each([
    ["google", "google"],
    ["yandex", "custom:yandex"],
  ] as const)("returns to this page after %s", async (service, provider) => {
    auth.signInWithOAuth.mockResolvedValue({ error: null });
    await signInWithService(auth as never, service);
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider,
      options: { redirectTo: "https://zaladdin.github.io/Vmeste/" },
    });
  });
  it("is offered only when the project switched it on", () => {
    expect(googleEnabled({ external: { google: true, email: true } })).toBe(
      true,
    );
    expect(googleEnabled({ external: { google: false } })).toBe(false);
    expect(googleEnabled(null)).toBe(false);
  });
});

describe("helpers", () => {
  it("recognizes a reset link", () => {
    expect(isRecoveryLink("#access_token=a&type=recovery")).toBe(true);
    expect(isRecoveryLink("#access_token=a&type=signup")).toBe(false);
    expect(isRecoveryLink("")).toBe(false);
  });
  it("falls back to a generic message for unknown codes", () => {
    expect(authErrorText("something_new")).toMatch(/Не удалось/);
  });
});

describe("coming back without a session", () => {
  const back = (hash: string, search = "") => returnErrorText({ hash, search });
  it("says nothing on an ordinary opening", () => {
    expect(back("")).toBe("");
    expect(back("#invite=abc", "?x=1")).toBe("");
    expect(back("#access_token=a&type=signup")).toBe("");
  });
  it("explains a cancelled sign-in, wherever the reason is", () => {
    expect(back("#error=access_denied")).toMatch(/отменён/);
    expect(back("", "?error=access_denied")).toMatch(/отменён/);
  });
  it("explains a missing address and an old letter", () => {
    expect(
      back(
        "#error=server_error&error_description=Error+getting+user+email+from+external+provider",
      ),
    ).toMatch(/Яндекс Почты/);
    expect(back("#error=access_denied&error_code=otp_expired")).toMatch(
      /устарела/,
    );
  });
  it("never shows the text from the address itself", () => {
    expect(back("#error=x&error_description=Call+me")).not.toMatch(/Call/);
  });
});
