import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleTrip } from "@/lib/model";
import type { TripRoom } from "@/lib/room-client";
import { ClaimRequests } from "./room-claims";
import {
  MemberRole,
  RoomFiles,
  canRemoveMember,
  groupLog,
  logLine,
} from "./room-admin";

const owner = "11111111-1111-4111-8111-111111111111";
const admin = "22222222-2222-4222-8222-222222222222";
const reader = "33333333-3333-4333-8333-333333333333";
const noop = () => undefined;
const stamp = "2026-12-08T10:00:00Z";

function room(patch: Partial<TripRoom> = {}): TripRoom {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    owner_id: owner,
    revision: 5,
    updated_at: stamp,
    trip: { ...sampleTrip, members: [{ id: "p1", name: "Elena" }], events: [] },
    members: [
      { user_id: owner, joined_at: stamp, display_name: "Оля", role: "owner" },
      {
        user_id: admin,
        joined_at: stamp,
        display_name: "Артём",
        role: "admin",
      },
      { user_id: reader, joined_at: stamp, display_name: null, role: "viewer" },
    ],
    links: [],
    claims: [],
    files: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        path: "44444444-4444-4444-8444-444444444444/55555555-5555-4555-8555-555555555555",
        name: "Билеты.pdf",
        size: 1_572_864,
        mime: "application/pdf",
        uploaded_by: admin,
        created_at: stamp,
      },
    ],
    ...patch,
  };
}

describe("room roles", () => {
  it("lets the organizer remove anyone, an admin only readers", () => {
    const value = room();
    expect(canRemoveMember(value, owner, admin)).toBe(true);
    expect(canRemoveMember(value, admin, reader)).toBe(true);
    expect(canRemoveMember(value, admin, owner)).toBe(false);
    expect(canRemoveMember(value, reader, admin)).toBe(false);
    expect(canRemoveMember(value, owner, owner)).toBe(false);
  });
  it("shows a role select only to the organizer", () => {
    const render = (userId: string, memberId: string, value = room()) =>
      renderToStaticMarkup(
        <MemberRole
          room={value}
          userId={userId}
          memberId={memberId}
          busy={false}
          onAction={noop}
        />,
      );
    expect(render(owner, admin)).toContain("<select");
    expect(render(admin, reader)).toContain("Читатель");
    expect(render(admin, reader)).not.toContain("<select");
    const old = room({
      members: room().members.map(({ role: _r, ...m }) => m),
    });
    expect(render(owner, admin, old)).not.toContain("<select");
  });
  it("shows others' claims to an admin but never their own", () => {
    const claims = [{ person_id: "p1", user_id: reader, created_at: stamp }];
    const html = (userId: string, value: TripRoom) =>
      renderToStaticMarkup(
        <ClaimRequests
          room={value}
          userId={userId}
          busy={false}
          onAction={noop}
        />,
      );
    expect(html(admin, room({ claims }))).toContain("Подтвердить");
    expect(html(reader, room({ claims }))).toBe("");
    expect(
      html(
        admin,
        room({
          claims: [{ person_id: "p1", user_id: admin, created_at: stamp }],
        }),
      ),
    ).toBe("");
  });
});

describe("RoomFiles", () => {
  const render = (userId: string, value = room()) =>
    renderToStaticMarkup(
      <RoomFiles
        room={value}
        userId={userId}
        busy={false}
        onAction={noop}
        onError={noop}
      />,
    );
  it("lists files for everyone and management for admins", () => {
    expect(render(reader)).toContain("Билеты.pdf");
    expect(render(reader)).toContain("1.5 МБ");
    expect(render(reader)).not.toContain("Добавить файл");
    expect(render(admin)).toContain("Добавить файл");
    expect(render(admin)).toContain("Удалить файл Билеты.pdf");
  });
  it("hides itself without the roles migration", () => {
    expect(render(owner, room({ files: undefined }))).toBe("");
  });
});

describe("groupLog", () => {
  it("folds a run of published plans and nothing else", () => {
    const entry = (id: number, action: "plan_published" | "member_joined") => ({
      id,
      actor: owner,
      action,
      subject: null,
      person_id: null,
      details: {},
      created_at: stamp,
    });
    const groups = groupLog([
      entry(5, "plan_published"),
      entry(4, "plan_published"),
      entry(3, "member_joined"),
      entry(2, "member_joined"),
      entry(1, "plan_published"),
    ]);
    expect(groups.map(({ entry: e, times }) => [e.id, times])).toEqual([
      [5, 2],
      [3, 1],
      [2, 1],
      [1, 1],
    ]);
  });
});

describe("logLine", () => {
  it("reads like a sentence with names, people and details", () => {
    const value = room();
    const entry = (patch: Partial<Parameters<typeof logLine>[1]>) => ({
      id: 1,
      actor: owner,
      action: "role_changed" as const,
      subject: admin,
      person_id: null,
      details: { role: "admin" },
      created_at: stamp,
      ...patch,
    });
    expect(logLine(value, entry({}))).toBe(
      "Оля изменил(а) роль — Артём → Администратор",
    );
    expect(
      logLine(
        value,
        entry({
          action: "person_linked",
          actor: admin,
          subject: reader,
          person_id: "p1",
          details: {},
        }),
      ),
    ).toBe("Артём связал(а) человека с аккаунтом — Аккаунт 33333333 (Elena)");
    expect(
      logLine(
        value,
        entry({
          action: "plan_published",
          actor: null,
          subject: null,
          details: {},
        }),
      ),
    ).toBe("Система опубликовал(а) план");
    expect(
      logLine(
        value,
        entry({
          action: "file_added",
          actor: admin,
          subject: null,
          details: { name: "Билеты.pdf" },
        }),
      ),
    ).toBe("Артём добавил(а) файл «Билеты.pdf»");
  });
});
