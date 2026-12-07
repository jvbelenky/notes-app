// Dragging in the list. The mouse uses HTML drag and drop, and click-and-hold on a row
// opens the tag bubbles; a finger is handled in touchDrag.ts. The drop rules are in drops.ts.
import { app } from "../state/app.svelte";
import { DESKTOP_HOLD_MS } from "./classify";
import { createDrops, openTagSpace, taggable, type ListDragHost } from "./drops";
import { installTouchDrag } from "./touchDrag";

export type { ChipPhase, ListDragHost, ZonePlace } from "./drops";

/** Rows and projects take HTML drag and drop only with a mouse; a finger long-presses instead. */
export const mouseDraggable = (): boolean => matchMedia("(pointer: fine)").matches;

const MOUSE_SLOP = 5;

export function installListDrag(list: HTMLElement, host: ListDragHost): () => void {
  const drops = createDrops(list, host);
  const inZone = (t: EventTarget | null) => t instanceof Element && !!t.closest("[data-tagzone]");

  function dragstart(e: DragEvent) {
    const target = e.target as Element;
    const row = target.closest<HTMLElement>(".item[data-id]");
    const head = app.ui.view === "notes" ? target.closest<HTMLElement>(".proj[data-tag]") : null;
    const el = row ?? head;
    if (!el || !e.dataTransfer) return;
    cancelHold();
    const id = row ? row.dataset.id! : head!.dataset.tag!;
    drops.begin({ kind: row ? "note" : "proj", id, el });
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", id);
    // changing the page inside dragstart would cancel the drag
    setTimeout(() => drops.showZone(), 0);
    requestAnimationFrame(() => drops.drag?.el.classList.add("dragging"));
  }
  function dragover(e: DragEvent) {
    if (!drops.drag) return;
    const v = drops.edgeSpeed(e.clientY);
    if (v && list.contains(e.target as Node)) list.scrollTop += v * 3;
    const z = inZone(e.target);
    host.zoneHot(z);
    if (z) {
      drops.clear();
      e.preventDefault();
    } else if (drops.mark(e.target, e.clientY)) e.preventDefault();
  }
  function drop(e: DragEvent) {
    const d = drops.drag;
    if (!d) return;
    e.preventDefault();
    if (inZone(e.target)) {
      drops.end();
      openTagSpace(d.id, "tap");
      return;
    }
    drops.perform();
    drops.end();
  }

  let held = false;
  let cancelHold = () => {};

  function mousedown(e: MouseEvent) {
    held = false;
    if (e.button !== 0 || (e.target as Element).closest("input, button")) return;
    const el = (e.target as Element).closest<HTMLElement>(".item[data-id]");
    if (!el || !taggable(el.dataset.id!)) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (m: MouseEvent) => {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) > MOUSE_SLOP) cancelHold();
    };
    const timer = setTimeout(() => {
      cancelHold();
      held = true;
      openTagSpace(el.dataset.id!, "tap");
    }, DESKTOP_HOLD_MS);
    cancelHold = () => {
      clearTimeout(timer);
      removeEventListener("mousemove", move);
      removeEventListener("mouseup", cancelHold);
      cancelHold = () => {};
    };
    addEventListener("mousemove", move);
    addEventListener("mouseup", cancelHold);
  }
  /** A hold that opened the bubbles is not also a click on the row. */
  function click(e: MouseEvent) {
    if (!held) return;
    held = false;
    e.stopPropagation();
    e.preventDefault();
  }

  const end = () => drops.end();
  list.addEventListener("dragstart", dragstart);
  list.addEventListener("dragend", end);
  document.addEventListener("dragover", dragover);
  document.addEventListener("drop", drop);
  list.addEventListener("mousedown", mousedown);
  list.addEventListener("click", click, { capture: true });
  const offTouch = installTouchDrag(list, drops, host);
  return () => {
    list.removeEventListener("dragstart", dragstart);
    list.removeEventListener("dragend", end);
    document.removeEventListener("dragover", dragover);
    document.removeEventListener("drop", drop);
    list.removeEventListener("mousedown", mousedown);
    list.removeEventListener("click", click, { capture: true });
    offTouch();
    cancelHold();
    drops.end();
  };
}
