"use client";
import { useEffect, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { inviteLink } from "@/lib/room-invite";
import "./invites.css";

const STATUS_MS = 4000;

/** A ready invite link: send it with the phone's share sheet or copy it. */
export function InviteLink({ code, title }: { code: string; title: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const link = inviteLink(code);
  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), STATUS_MS);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  async function share() {
    try {
      await navigator.share({
        title: "Вместе",
        text: `Приглашаю в поездку «${title}». План — по ссылке:`,
        url: link,
      });
    } catch (failure) {
      // Closing the share sheet is not a failure.
      if (failure instanceof Error && failure.name === "AbortError") return;
      await copy();
    }
  }
  return (
    <div className="invite-link">
      <code>{link}</code>
      <div className="invite-buttons">
        {canShare ? (
          <button
            type="button"
            className="button primary"
            onClick={() => void share()}
          >
            <Share2 size={17} aria-hidden="true" />
            Отправить ссылку
          </button>
        ) : null}
        <button
          type="button"
          className={`button ${canShare ? "secondary" : "primary"}`}
          onClick={() => void copy()}
        >
          {status === "copied" ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <Copy size={17} aria-hidden="true" />
          )}
          {status === "copied" ? "Скопировано" : "Скопировать ссылку"}
        </button>
      </div>
      <p role="status" className="invite-status">
        {status === "copied"
          ? "Ссылка скопирована. Вставьте её в чат с друзьями."
          : status === "failed"
            ? "Не удалось скопировать. Выделите ссылку выше и скопируйте вручную."
            : ""}
      </p>
    </div>
  );
}
