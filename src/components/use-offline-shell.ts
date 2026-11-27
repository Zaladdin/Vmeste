"use client";
import { useEffect, useState } from "react";
import { publicPath } from "@/lib/deployment";

/**
 * Register the service worker in production and report when it confirms the
 * app shell is cached. Offline is advertised only after that confirmation.
 */
export function useOfflineShell(): boolean {
  const [offlineReady, setOfflineReady] = useState(false);
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator)
    )
      return;
    let cancelled = false;
    const message = (event: MessageEvent) => {
      if (!cancelled && event.data?.type === "OFFLINE_READY")
        setOfflineReady(true);
    };
    navigator.serviceWorker.addEventListener("message", message);
    navigator.serviceWorker
      .register(publicPath("/sw.js"), { scope: publicPath("/") })
      .then(async (registration) => {
        const worker =
          registration.installing ??
          registration.waiting ??
          registration.active;
        if (!worker) return;
        if (worker.state !== "activated") {
          await new Promise<void>((resolve, reject) => {
            const changed = () => {
              if (
                worker.state === "activated" ||
                worker.state === "redundant"
              ) {
                worker.removeEventListener("statechange", changed);
                if (worker.state === "activated") resolve();
                else reject(new Error("Service worker did not activate"));
              }
            };
            worker.addEventListener("statechange", changed);
            changed();
          });
        }
        if (cancelled) return;
        const urls = performance
          .getEntriesByType("resource")
          .map((r) => r.name)
          .filter((url) =>
            url.startsWith(location.origin + publicPath("/_next/static/")),
          );
        worker.postMessage({ type: "CACHE_SHELL", urls });
      })
      .catch(() => {
        /* Local plan remains available; no offline-ready claim on failure. */
      });
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("message", message);
    };
  }, []);
  return offlineReady;
}
