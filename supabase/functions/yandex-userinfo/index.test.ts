import { beforeAll, beforeEach, expect, it, vi } from "vitest";

let handler: (request: Request) => Promise<Response>;
const yandex = vi.fn();
const call = (
  init: RequestInit = { headers: { authorization: "Bearer t0k" } },
) => handler(new Request("https://project.example/functions/v1/x", init));
const profile = (body: unknown, status = 200) =>
  yandex.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeAll(async () => {
  vi.stubGlobal("Deno", {
    serve: (given: typeof handler) => {
      handler = given;
    },
  });
  await import("./index");
});
beforeEach(() => {
  yandex.mockReset();
  vi.stubGlobal("fetch", yandex);
});

it("renames the Yandex fields for Supabase", async () => {
  profile({
    id: "1000034426",
    login: "ivan",
    default_email: "Ivan@yandex.ru",
    real_name: "Иван Иванов",
  });
  const response = await call();
  expect(await response.json()).toEqual({
    sub: "1000034426",
    email: "ivan@yandex.ru",
    email_verified: true,
    name: "Иван Иванов",
  });
  expect(yandex).toHaveBeenCalledWith(
    "https://login.yandex.ru/info?format=json",
    expect.objectContaining({ headers: { authorization: "OAuth t0k" } }),
  );
});

it("prefers an address issued by Yandex over a foreign one", async () => {
  profile({
    id: "1",
    default_email: "ivan@gmail.com",
    emails: ["ivan@gmail.com", "ivan@ya.ru"],
  });
  expect(await (await call()).json()).toMatchObject({ email: "ivan@ya.ru" });
});

it.each([
  "victim@gmail.com",
  "victim@yandex.ru.evil.com",
  "victim@evil-yandex.ru",
  "a@evil.com@yandex.ru",
])("never vouches for %s", async (address) => {
  profile({ id: "1", default_email: address, emails: [address] });
  expect(await (await call()).json()).toEqual({ sub: "1" });
});

it("rejects a missing token without calling Yandex", async () => {
  expect((await call({})).status).toBe(401);
  expect((await call({ method: "POST" })).status).toBe(405);
  expect(yandex).not.toHaveBeenCalled();
});

it("fails closed on a refused token, an odd answer or no network", async () => {
  profile({}, 401);
  expect((await call()).status).toBe(401);
  profile({ default_email: "ivan@yandex.ru" });
  expect((await call()).status).toBe(502);
  yandex.mockResolvedValue(new Response("<html>"));
  expect((await call()).status).toBe(502);
  yandex.mockRejectedValue(new TypeError("network"));
  expect((await call()).status).toBe(502);
});
