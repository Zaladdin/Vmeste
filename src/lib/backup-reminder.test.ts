import { describe, expect, it } from "vitest";
import { sampleTrip, type Trip } from "./model";
import { backupState, parseBackupInfo } from "./backup-reminder";

const DAY = 86_400_000;
const trip: Trip = { ...sampleTrip, revision: 5 }; // 2027-05-10 … 2027-05-15
const now = Date.parse("2027-05-06T12:00:00Z");
const state = (info: Parameters<typeof backupState>[1], today = "2027-05-06") =>
  backupState(trip, info, 0, now, today);

describe("backup reminder", () => {
  it("stays quiet when there is nothing to lose", () => {
    expect(
      backupState({ ...trip, events: [] }, {}, 0, now, "2027-05-06").level,
    ).toBe("empty");
  });
  it("asks for a first copy and shows a banner right before the trip", () => {
    const result = state({});
    expect(result.level).toBe("never");
    expect(result.urgent).toBe(true);
  });
  it("is not urgent a month before the trip", () => {
    expect(state({}, "2027-04-01").urgent).toBe(false);
    expect(state({}, "2027-05-20").urgent).toBe(false);
  });
  it("notices edits made after the copy", () => {
    const result = state({ at: now - DAY, revision: 4 });
    expect(result.level).toBe("changed");
    expect(result.text).toContain("после неё план менялся");
  });
  it("calls an old copy stale and a recent one fresh", () => {
    expect(state({ at: now - 20 * DAY, revision: 5 }).level).toBe("stale");
    const fresh = state({ at: now - DAY, revision: 5 });
    expect(fresh.level).toBe("fresh");
    expect(fresh.urgent).toBe(false);
  });
  it("hides the banner while snoozed", () => {
    expect(state({ snoozedUntil: now + DAY }).urgent).toBe(false);
    expect(state({ snoozedUntil: now - DAY }).urgent).toBe(true);
  });
  it("reads only valid stored values", () => {
    expect(parseBackupInfo({ at: 10, revision: 2, snoozedUntil: "x" })).toEqual(
      { at: 10, revision: 2 },
    );
    expect(parseBackupInfo(null)).toEqual({});
  });
});
