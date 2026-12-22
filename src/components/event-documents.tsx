"use client";
import type { ReactNode } from "react";
import { FileText } from "lucide-react";
import type { StoredDocument } from "@/lib/model";

/**
 * Opens an event's file. One file opens at once; several unfold into a short
 * list to choose from.
 */
export function OpenEventDocuments({
  documents,
  label,
  eventTitle,
  className,
  icon,
  onOpenDocument,
}: {
  /** Only the documents linked to this event; at least one. */
  documents: StoredDocument[];
  label: string;
  eventTitle: string;
  className: string;
  icon?: ReactNode;
  onOpenDocument: (documentId: string) => void;
}) {
  if (documents.length === 1)
    return (
      <button
        className={className}
        aria-label={`${label}: ${eventTitle}`}
        onClick={() => onOpenDocument(documents[0].id)}
      >
        {icon}
        {label}
      </button>
    );
  return (
    <details className="event-files">
      <summary
        className={className}
        aria-label={`${label} · ${documents.length}: ${eventTitle}`}
      >
        {icon}
        {label} · {documents.length}
      </summary>
      <ul>
        {documents.map((document) => (
          <li key={document.id}>
            <button
              onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                onOpenDocument(document.id);
              }}
            >
              <FileText size={17} aria-hidden="true" />
              <span>{document.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
