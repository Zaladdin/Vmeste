import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import type { StoredDocument } from "@/lib/model";
import { OpenEventDocuments } from "./event-documents";

const file = (id: string) =>
  ({ id, tripId: "trip", name: `${id}.pdf` }) as StoredDocument;
const props = {
  label: "Открыть билет",
  eventTitle: "Баку → Рим",
  className: "button",
};

describe("opening an event's documents", () => {
  it("opens a single file straight from the button", () => {
    const onOpenDocument = vi.fn();
    const button = OpenEventDocuments({
      ...props,
      documents: [file("ticket")],
      onOpenDocument,
    }) as ReactElement<{ onClick: () => void }>;
    expect(button.type).toBe("button");
    button.props.onClick();
    expect(onOpenDocument).toHaveBeenCalledWith("ticket");
  });
  it("lists the files when there are several", () => {
    const html = renderToStaticMarkup(
      <OpenEventDocuments
        {...props}
        documents={[file("there"), file("back")]}
        onOpenDocument={vi.fn()}
      />,
    );
    expect(html).toContain("Открыть билет · 2");
    expect(html).toContain("there.pdf");
    expect(html).toContain("back.pdf");
  });
});
