import { describe, expect, it } from "vitest";
import type { StoredDocument } from "./model";
import { recognitionReadiness, waitsTooLong } from "./recognition-readiness";

const now = Date.parse("2026-12-22T12:00:00Z");
const status = (state: "available" | "paused", ageMs = 0) => ({
  user_id: "00000000-0000-4000-8000-000000000001",
  state,
  remaining: 3,
  daily_limit: 10,
  observed_at: new Date(now - ageMs).toISOString(),
});

describe("recognition readiness", () => {
  it("is ready only while the computer reports itself available", () => {
    expect(recognitionReadiness(status("available"), now)).toBe("ready");
    expect(recognitionReadiness(status("available", 3_600_000), now)).toBe(
      "asleep",
    );
    expect(recognitionReadiness(status("paused"), now)).toBe("asleep");
  });
  it("is missing for an account that never had a computer connected", () => {
    expect(recognitionReadiness(null, now)).toBe("missing");
  });
});

describe("waiting for recognition", () => {
  const doc = (state: "queued" | "processing", startedAt?: number) =>
    ({
      recognition: { status: state, message: "", startedAt },
    }) as StoredDocument;
  it("offers manual entry after ten minutes in the queue", () => {
    expect(waitsTooLong(doc("queued", now - 9 * 60_000), now)).toBe(false);
    expect(waitsTooLong(doc("queued", now - 11 * 60_000), now)).toBe(true);
    expect(waitsTooLong(doc("queued"), now)).toBe(true);
    expect(waitsTooLong(doc("processing", now - 3_600_000), now)).toBe(false);
  });
});
