import { describe, expect, it } from "vitest";
import { sampleTrip } from "./model";
import type { TripRoom } from "./room-client";
import {
  claimMatch,
  selfStatus,
  selfSuggestions,
  unlinkedPeople,
} from "./room-identity";

const owner = "11111111-1111-4111-8111-111111111111";
const john = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";

function room(patch: Partial<TripRoom> = {}): TripRoom {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    owner_id: owner,
    revision: 3,
    updated_at: "2026-12-07T10:00:00Z",
    trip: {
      ...sampleTrip,
      members: [
        { id: "p-john", name: "SMITH/JOHN MR" },
        { id: "p-jane", name: "Jane Smith" },
        { id: "p-mehdi", name: "Mehdi Mammadov" },
      ],
      events: [],
    },
    members: [
      { user_id: owner, joined_at: "2026-12-07T10:00:00Z", display_name: null },
      {
        user_id: john,
        joined_at: "2026-12-07T10:01:00Z",
        display_name: "John Smith",
      },
      {
        user_id: other,
        joined_at: "2026-12-07T10:02:00Z",
        display_name: "M. Mammadov",
      },
    ],
    links: [],
    claims: [],
    ...patch,
  };
}

describe("selfSuggestions", () => {
  it("finds the ticket passenger for a registered name, skipping relatives", () => {
    const result = selfSuggestions(room(), ["John Smith"]);
    expect(result.map((s) => [s.personId, s.level])).toEqual([
      ["p-john", "high"],
    ]);
  });

  it("offers initials as medium confidence", () => {
    expect(
      selfSuggestions(room(), ["M. Mammadov"]).map((s) => s.level),
    ).toEqual(["medium"]);
  });

  it("never suggests a person already linked to an account", () => {
    const linked = room({ links: [{ person_id: "p-john", user_id: other }] });
    expect(selfSuggestions(linked, ["John Smith"])).toEqual([]);
    expect(unlinkedPeople(linked).map((p) => p.id)).toEqual([
      "p-jane",
      "p-mehdi",
    ]);
  });

  it("suggests nothing without a name", () => {
    expect(selfSuggestions(room(), ["", "  "])).toEqual([]);
  });
});

describe("selfStatus", () => {
  it("tells linked, pending, open and organizer apart", () => {
    expect(selfStatus(room(), john)).toEqual({ kind: "open" });
    expect(selfStatus(room(), owner)).toEqual({ kind: "owner" });
    expect(
      selfStatus(
        room({
          claims: [
            {
              person_id: "p-john",
              user_id: john,
              created_at: "2026-12-07T10:03:00Z",
            },
          ],
        }),
        john,
      ),
    ).toEqual({ kind: "pending", personId: "p-john", name: "SMITH/JOHN MR" });
    expect(
      selfStatus(
        room({ links: [{ person_id: "p-john", user_id: john }] }),
        john,
      ),
    ).toMatchObject({ kind: "linked", personId: "p-john" });
  });
});

describe("claimMatch", () => {
  it("rates a claim by the claimant's room name", () => {
    expect(
      claimMatch(room(), { user_id: john, person_id: "p-john" })?.level,
    ).toBe("high");
    expect(claimMatch(room(), { user_id: john, person_id: "p-mehdi" })).toBe(
      null,
    );
    expect(claimMatch(room(), { user_id: owner, person_id: "p-john" })).toBe(
      null,
    );
  });
});
