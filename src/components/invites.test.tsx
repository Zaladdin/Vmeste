import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleTrip } from "@/lib/model";
import type { TripRoom } from "@/lib/room-client";
import { sharedPlan } from "@/lib/shared-plan";
import { InvitationBody, type Invitation } from "./invite-dialog";
import { JoinedRoom } from "./join-dialog";

const owner = "11111111-1111-4111-8111-111111111111";
const friend = "22222222-2222-4222-8222-222222222222";
const stamp = "2026-12-22T10:00:00Z";
const code = "a".repeat(32);
const noop = () => undefined;
const room = (patch: Partial<TripRoom> = {}): TripRoom => ({
  id: "44444444-4444-4444-8444-444444444444",
  owner_id: owner,
  revision: 2,
  updated_at: stamp,
  trip: sharedPlan(sampleTrip),
  members: [
    { user_id: owner, joined_at: stamp, role: "owner" },
    {
      user_id: friend,
      joined_at: stamp,
      role: "viewer",
      display_name: "Анна",
    },
  ],
  links: [],
  claims: [],
  files: [],
  ...patch,
});
const body = (
  invitation: Invitation,
  userId = owner,
  trip: typeof sampleTrip = sampleTrip,
) =>
  renderToStaticMarkup(
    <InvitationBody
      trip={trip}
      userId={userId}
      invitation={invitation}
      busy={false}
      onCreate={noop}
      onReplace={noop}
      onPublish={noop}
    />,
  );

beforeEach(() =>
  vi.stubGlobal("location", {
    origin: "https://zaladdin.github.io",
    pathname: "/Vmeste/",
  }),
);
afterEach(() => vi.unstubAllGlobals());

describe("inviting", () => {
  it("says what friends will see before the first link", () => {
    const html = body({ room: null, code: null });
    expect(html).toContain("Создать ссылку");
    expect(html).toContain("расходы — тоже, пока вы не");
  });
  it("shows the ready link and who has joined", () => {
    const html = body({ room: room(), code });
    expect(html).toContain(`https://zaladdin.github.io/Vmeste/#join=${code}`);
    expect(html).toContain("Анна");
    expect(html).not.toContain("Обновить план для друзей");
  });
  it("warns that friends see an older plan", () => {
    const changed = { ...sampleTrip, title: "Новое название" };
    expect(body({ room: room(), code }, owner, changed)).toContain(
      "Обновить план для друзей",
    );
  });
  it("does not call an older trip on this device newer", () => {
    const changed = { ...sampleTrip, title: "Старое название" };
    const invitation = { room: room(), code, newerElsewhere: true };
    const html = body(invitation, owner, changed);
    expect(html).toContain("обновили его с другого устройства");
    expect(html).not.toContain("ещё не отправлены");
  });
  it("explains that a new link replaces an unknown one", () => {
    const html = body({ room: room(), code: null });
    expect(html).toContain("прежняя перестанет работать");
    expect(html).not.toContain("#join=");
  });
  it("sends a reader to the organizer", () => {
    const html = body({ room: room(), code: null }, friend);
    expect(html).toContain("приглашает организатор");
    expect(html).not.toContain("<button");
  });
});

describe("after joining", () => {
  const joined = (userId: string) =>
    renderToStaticMarkup(
      <JoinedRoom
        room={room()}
        userId={userId}
        busy={false}
        onAction={noop}
        onOpen={noop}
      />,
    );
  it("shows the trip, asks who the friend is and opens the plan", () => {
    const html = joined(friend);
    expect(html).toContain(sampleTrip.title);
    expect(html).toContain("Это вы?");
    expect(html).toContain("Открыть план");
  });
  it("does not offer the friend to be the organizer's 'Вы'", () => {
    expect(joined(friend)).not.toContain(">Вы<");
    const alone = { ...sampleTrip, members: [{ id: "me", name: "Вы" }] };
    const html = renderToStaticMarkup(
      <JoinedRoom
        room={room({ trip: sharedPlan(alone) })}
        userId={friend}
        busy={false}
        onAction={noop}
        onOpen={noop}
      />,
    );
    expect(html).not.toContain("Это вы?");
  });
  it("tells the organizer it is their own trip", () => {
    expect(joined(owner)).toContain("вы её организатор");
  });
});
