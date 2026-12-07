import type { AppState } from "./state/app.svelte";

type Layer = (e: KeyboardEvent) => boolean;

const layers: Layer[] = [];

/** Layers run newest-first, before global shortcuts; returning true consumes the event. */
export function pushKeyLayer(handler: Layer): () => void {
  layers.push(handler);
  return () => {
    const i = layers.lastIndexOf(handler);
    if (i >= 0) layers.splice(i, 1);
  };
}

export function installShortcuts(app: AppState): () => void {
  const onKey = (e: KeyboardEvent) => {
    for (let i = layers.length - 1; i >= 0; i--) {
      if (layers[i](e)) {
        e.preventDefault();
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "\\") {
      e.preventDefault();
      app.setUi("railHidden", !app.ui.railHidden);
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
