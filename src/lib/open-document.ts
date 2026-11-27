import type { StoredDocument } from "./model";

/**
 * Open a stored document in a new tab, or save it as a file.
 * Call it directly from a click handler: the viewer tab opens before the
 * document is read, so browsers still treat it as a user action. The address
 * of a viewed file is not revoked, since that tab may reload or save it later;
 * it is released when this page closes.
 */
export async function openDocument(
  load: () => Promise<StoredDocument | undefined>,
  mode: "view" | "download",
): Promise<void> {
  const viewer = mode === "view" ? window.open("", "_blank") : null;
  try {
    const doc = await load();
    if (!doc) throw new Error("Документ не найден на этом устройстве");
    const url = URL.createObjectURL(doc.blob);
    if (viewer) {
      viewer.location.href = url;
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = doc.name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    viewer?.close();
    throw error;
  }
}
