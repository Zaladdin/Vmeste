"use client";
import { useRef, type ReactNode } from "react";
import { DOCUMENT_ACCEPT } from "@/lib/attach-documents";

/** A button that opens the device's file picker right away. */
export function FileButton({
  className,
  disabled,
  label,
  onFiles,
  children,
}: {
  className?: string;
  disabled?: boolean;
  /** Accessible name when the visible text is not enough. */
  label?: string;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        aria-label={label}
        onClick={() => input.current?.click()}
      >
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={DOCUMENT_ACCEPT}
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // The same file can be picked again after an error.
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
