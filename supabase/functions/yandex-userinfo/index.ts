/**
 * Supabase Edge Function: Yandex ID profile in the format Supabase Auth reads.
 *
 * Supabase Auth expects `sub` and `email`; Yandex answers with `id` and
 * `default_email`, and the provider form has no way to rename them. Auth calls
 * this address as the "UserInfo URL" with the person's Yandex token. Nothing is
 * stored or logged, and no keys are needed.
 *
 * One file on purpose: it is pasted into the Supabase dashboard as is.
 * "Verify JWT" must be off: the token here is Yandex's, not Supabase's.
 */
export {};

declare const Deno: {
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const YANDEX_PROFILE = "https://login.yandex.ru/info?format=json";
const TIMEOUT_MS = 8000;

/**
 * Addresses issued by Yandex itself. Only these are passed on as verified:
 * Supabase opens an existing account with the same verified address, so an
 * address Yandex does not own must never get in.
 */
const YANDEX_MAIL =
  /^[^\s@]+@(ya\.ru|yandex\.(ru|com|az|by|kz|uz|tj|tm|md|ua|ee|lt|lv|fr|co\.il|com\.(am|ge|tr)))$/i;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Null when the answer is not a Yandex profile. */
function toClaims(profile: unknown): Record<string, unknown> | null {
  if (typeof profile !== "object" || profile === null) return null;
  const data = profile as Record<string, unknown>;
  const id = text(data.id);
  if (!id) return null;
  const addresses = [
    data.default_email,
    ...(Array.isArray(data.emails) ? data.emails : []),
  ].map(text);
  const email = addresses.find((address) => YANDEX_MAIL.test(address));
  const name = text(data.real_name) || text(data.display_name);
  return {
    sub: id,
    ...(email ? { email: email.toLowerCase(), email_verified: true } : {}),
    ...(name ? { name } : {}),
  };
}

function answer(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

Deno.serve(async (request) => {
  if (request.method !== "GET") return answer(405, { error: "method" });
  const token = /^Bearer ([\w.~+/=-]{1,4096})$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!token) return answer(401, { error: "token" });
  try {
    const response = await fetch(YANDEX_PROFILE, {
      headers: { authorization: `OAuth ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403)
      return answer(401, { error: "token" });
    const claims = response.ok ? toClaims(await response.json()) : null;
    return claims ? answer(200, claims) : answer(502, { error: "yandex" });
  } catch {
    return answer(502, { error: "yandex" });
  }
});
