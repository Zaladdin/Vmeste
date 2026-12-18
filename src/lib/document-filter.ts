import { linkedEventIds, type StoredDocument, type Trip } from "./model";

export type DocumentCategory = "tickets" | "stays" | "other";
export type DocumentFilter = {
  query: string;
  category: DocumentCategory | "all";
};

export const DOCUMENT_CATEGORIES: {
  id: DocumentFilter["category"];
  label: string;
}[] = [
  { id: "all", label: "Все" },
  { id: "tickets", label: "Билеты" },
  { id: "stays", label: "Брони" },
  { id: "other", label: "Другие" },
];

function linkedEvents(document: StoredDocument, trip: Trip) {
  const ids = new Set(linkedEventIds(document));
  return trip.events.filter((event) => ids.has(event.id));
}

/** Tickets for flights and transfers, bookings for stays, the rest other. */
export function documentCategory(
  document: StoredDocument,
  trip: Trip,
): DocumentCategory {
  const kinds = linkedEvents(document, trip).map((event) => event.kind);
  if (kinds.some((kind) => kind === "flight" || kind === "transport"))
    return "tickets";
  if (kinds.includes("stay")) return "stays";
  return "other";
}

/** Documents in the chosen category whose name or events match the query. */
export function filterDocuments(
  documents: StoredDocument[],
  trip: Trip,
  { query, category }: DocumentFilter,
): StoredDocument[] {
  const needle = query.trim().toLocaleLowerCase("ru");
  return documents.filter((document) => {
    if (category !== "all" && documentCategory(document, trip) !== category)
      return false;
    if (!needle) return true;
    const text = [
      document.name,
      ...linkedEvents(document, trip).map((event) => event.title),
    ]
      .join(" ")
      .toLocaleLowerCase("ru");
    return text.includes(needle);
  });
}
