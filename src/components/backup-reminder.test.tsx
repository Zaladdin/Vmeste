import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BackupReminder } from "./backup-reminder";

const render = (urgent: boolean) =>
  renderToStaticMarkup(
    <BackupReminder
      state={{ level: "never", urgent, text: "Резервной копии ещё нет." }}
      busy={false}
      onBackup={() => undefined}
      onLater={() => undefined}
    />,
  );

describe("Backup reminder banner", () => {
  it("offers a backup and a snooze when urgent", () => {
    const html = render(true);
    expect(html).toContain("Резервной копии ещё нет.");
    expect(html).toContain("Сделать копию");
    expect(html).toContain("Позже");
  });
  it("renders nothing otherwise", () => {
    expect(render(false)).toBe("");
  });
});
