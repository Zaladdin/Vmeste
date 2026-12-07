import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleTrip } from "@/lib/model";
import type { TripRoom } from "@/lib/room-client";
import { ClaimRequests, SelfClaim } from "./room-claims";

const owner = "11111111-1111-4111-8111-111111111111";
const john = "22222222-2222-4222-8222-222222222222";
const noop = () => undefined;

function room(patch: Partial<TripRoom> = {}): TripRoom {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    owner_id: owner,
    revision: 2,
    updated_at: "2026-12-07T10:00:00Z",
    trip: {
      ...sampleTrip,
      members: [
        { id: "p-john", name: "SMITH/JOHN MR" },
        { id: "p-jane", name: "Jane Smith" },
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
    ],
    links: [],
    claims: [],
    ...patch,
  };
}
const self = (value: TripRoom, userId = john) =>
  renderToStaticMarkup(
    <SelfClaim room={value} userId={userId} busy={false} onAction={noop} />,
  );

describe("SelfClaim", () => {
  it("asks 'Is this you?' with the matching passenger", () => {
    const html = self(room());
    expect(html).toContain("Это вы?");
    expect(html).toContain("SMITH/JOHN MR");
    expect(html).toContain("Да, это я");
  });
  it("shows a pending request and the linked state", () => {
    const claim = {
      person_id: "p-john",
      user_id: john,
      created_at: "2026-12-07T10:02:00Z",
    };
    expect(self(room({ claims: [claim] }))).toContain("Отменить запрос");
    expect(
      self(room({ links: [{ person_id: "p-john", user_id: john }] })),
    ).toContain("Вы в плане");
  });
  it("hides itself for the organizer and without the claims migration", () => {
    expect(self(room(), owner)).toBe("");
    expect(self(room({ claims: undefined }))).toBe("");
  });
});

describe("ClaimRequests", () => {
  it("lists open requests only for the organizer", () => {
    const value = room({
      claims: [
        {
          person_id: "p-john",
          user_id: john,
          created_at: "2026-12-07T10:02:00Z",
        },
      ],
    });
    const html = renderToStaticMarkup(
      <ClaimRequests
        room={value}
        userId={owner}
        busy={false}
        onAction={noop}
      />,
    );
    expect(html).toContain("John Smith → SMITH/JOHN MR");
    expect(html).toContain("Подтвердить");
    expect(
      renderToStaticMarkup(
        <ClaimRequests
          room={value}
          userId={john}
          busy={false}
          onAction={noop}
        />,
      ),
    ).toBe("");
  });
});
