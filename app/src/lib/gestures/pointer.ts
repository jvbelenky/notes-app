// Dragging notes in the list: reorder them in a project, file them into a project
// or Stream, drop them on Archive, or carry them into the Tag zone for the tag bubbles.
// One set of drop rules, driven by the mouse (HTML drag and drop) or a finger (long-press).
import { app } from "../state/app.svelte";
import { isPhone, toggleArchive } from "../ui/noteActions";
import { classify, DESKTOP_HOLD_MS, LONG_PRESS_MS } from "./classify";

/** Where the Tag zone sits: over the list on desktop, or (null) at the top of the screen. */
export type ZonePlace = { left: number; width: number } | null;

export interface ListDragHost {
  rename(id: string): void;
  /** Shows the Tag zone (`false` hides it). */
  zone(place: ZonePlace | false): void;
  zoneHot(hot: boolean): void;
}

export type ChipPhase = "move" | "drop" | "cancel";

/** Asks the app to open the tag bubbles for a note. */
function openTagSpace(noteId: string, mode: "drag" | "tap") {
  window.dispatchEvent(new CustomEvent("notes:tagspace", { detail: { noteId, mode } }));
}
/** Drives the chip in the open tag bubbles. */
function chip(x: number, y: number, phase: ChipPhase) {
  window.dispatchEvent(new CustomEvent("notes:chip", { detail: { x, y, phase } }));
}

const vibrate = (ms: number) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not allowed here */
  }
};

/** Rows take HTML drag and drop only with a mouse; a finger long-presses instead. */
export const mouseDraggable = (): boolean => matchMedia("(pointer: fine)").matches;

const EDGE = 40;
const MOVE_SLOP = 6;
const MOUSE_SLOP = 5;
const ZONE_REACH = 10;
const DROPS = ["drop-before", "drop-after", "drop-into", "drop-target"];

export function installListDrag(list: HTMLElement, host: ListDragHost): () => void {
  let drag: { id: string; el: HTMLElement } | null = null;

  const clearDrop = () =>
    document.querySelectorAll("." + DROPS.join(", .")).forEach((x) => x.classList.remove(...DROPS));

  const zonePlace = (): ZonePlace => {
    if (isPhone()) return null;
    const r = (list.closest("[data-rail]") ?? list).getBoundingClientRect();
    return { left: r.left + r.width / 2, width: r.width - 16 };
  };

  const blobHead = (el: Element | null) =>
    el?.querySelector<HTMLElement>(":scope > [data-tag], :scope > [data-stream]") ?? null;

  /** Marks what `target` would do with the dragged note; true if it takes the drop. */
  function markDrop(target: EventTarget | null, y: number): boolean {
    clearDrop();
    if (!drag || !(target instanceof Element)) return false;
    const tab = target.closest("[data-archive-tab]");
    if (tab) {
      tab.classList.add("drop-target");
      return true;
    }
    if (app.ui.view !== "notes") return false;
    const it = target.closest<HTMLElement>(".item[data-id]");
    if (it) {
      if (it === drag.el || it.dataset.now !== undefined) return false;
      const blob = it.parentElement;
      if (blob === drag.el.parentElement && blobHead(blob)) {
        const r = it.getBoundingClientRect();
        it.classList.add(y < r.top + r.height / 2 ? "drop-before" : "drop-after");
        return true;
      }
      const head = blobHead(blob);
      if (!head) return false;
      head.classList.add("drop-into");
      return true;
    }
    const pr = target.closest<HTMLElement>("[data-tag], [data-stream]");
    if (pr && list.contains(pr)) {
      pr.classList.add("drop-into");
      return true;
    }
    return false;
  }

  function performDrop() {
    if (!drag) return;
    const id = drag.id;
    const n = app.notes.find((x) => x.id === id);
    const tgt = document.querySelector<HTMLElement>("." + DROPS.join(", ."));
    const mode = DROPS.find((c) => tgt?.classList.contains(c));
    clearDrop();
    if (!n || !tgt) return;
    if (mode === "drop-target") {
      toggleArchive(app, id);
    } else if (mode === "drop-into") {
      const tid = tgt.dataset.tag;
      if (!tid) {
        if (n.tags.length) app.setTags(id, []);
        return;
      }
      if (!n.tags.includes(tid)) app.setTags(id, [...n.tags, tid]);
      if (!app.ui.expanded.includes(tid)) app.setUi("expanded", [...app.ui.expanded, tid]);
    } else {
      const sibs = [...tgt.parentElement!.querySelectorAll<HTMLElement>(":scope > .item[data-id]")]
        .map((x) => x.dataset.id!)
        .filter((x) => x !== id);
      const i = sibs.indexOf(tgt.dataset.id!) + (mode === "drop-before" ? 0 : 1);
      app.reorder(id, sibs[i - 1] ?? null, sibs[i] ?? null);
    }
  }

  /** How fast to scroll the list with the pointer at `y`: negative up, 0 away from the edges. */
  function edgeSpeed(y: number): number {
    const r = list.getBoundingClientRect();
    const bar = document.querySelector("[data-tabbar]")?.getBoundingClientRect();
    const bottom = bar && bar.top > r.top ? Math.min(r.bottom, bar.top) : r.bottom;
    if (y < r.top + EDGE) return -(r.top + EDGE - y) / 3;
    if (y > bottom - EDGE) return (y - (bottom - EDGE)) / 3;
    return 0;
  }

  const inZone = (t: EventTarget | null) => t instanceof Element && !!t.closest("[data-tagzone]");

  function endDrag() {
    drag?.el.classList.remove("dragging");
    drag = null;
    clearDrop();
    host.zone(false);
  }

  // ── mouse: HTML drag and drop, and click-and-hold for the bubbles ──

  let held = false;
  let cancelHold = () => {};

  function dragstart(e: DragEvent) {
    const el = (e.target as Element).closest<HTMLElement>(".item[data-id]");
    if (!el || !e.dataTransfer) return;
    cancelHold();
    drag = { id: el.dataset.id!, el };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", el.dataset.id!);
    // changing the page inside dragstart would cancel the drag
    setTimeout(() => drag && host.zone(zonePlace()), 0);
    requestAnimationFrame(() => drag?.el.classList.add("dragging"));
  }
  function dragover(e: DragEvent) {
    if (!drag) return;
    const v = edgeSpeed(e.clientY);
    if (v && list.contains(e.target as Node)) list.scrollTop += v * 3;
    const z = inZone(e.target);
    host.zoneHot(z);
    if (z) {
      clearDrop();
      e.preventDefault();
    } else if (markDrop(e.target, e.clientY)) e.preventDefault();
  }
  function drop(e: DragEvent) {
    if (!drag) return;
    e.preventDefault();
    const id = drag.id;
    if (inZone(e.target)) {
      endDrag();
      openTagSpace(id, "tap");
      return;
    }
    performDrop();
    endDrag();
  }

  function mousedown(e: MouseEvent) {
    held = false;
    if (e.button !== 0 || (e.target as Element).closest("input, button")) return;
    const el = (e.target as Element).closest<HTMLElement>(".item[data-id]");
    if (!el) return;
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

  // ── touch: long-press lifts the row; carry it to a drop, or into the Tag zone ──

  type Press = {
    el: HTMLElement;
    id: string;
    x: number;
    y: number;
    t0: number;
    lastX: number;
    lastY: number;
    timer: ReturnType<typeof setTimeout>;
    raf: number;
    lifted: boolean;
    moved: boolean;
    bubbles: boolean;
    ghost?: HTMLElement;
    gy: number;
  };
  let lp: Press | null = null;

  // what's under the finger, looking through the toast, the + button and the ghost
  const hitAt = (x: number, y: number) =>
    document.elementsFromPoint(x, y).find((el) => !el.closest(".toast, .fab, .touch-ghost")) ?? null;

  const overZone = (x: number, y: number) => {
    const r = document.querySelector("[data-tagzone]")?.getBoundingClientRect();
    return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom + ZONE_REACH;
  };

  function touchstart(e: TouchEvent) {
    if (e.touches.length !== 1) {
      endTouch(true);
      return;
    }
    if ((e.target as Element).closest("input, button")) return;
    const el = (e.target as Element).closest<HTMLElement>(".item[data-id]");
    if (!el) return;
    const t = e.touches[0];
    lp = {
      el,
      id: el.dataset.id!,
      x: t.clientX,
      y: t.clientY,
      t0: performance.now(),
      lastX: t.clientX,
      lastY: t.clientY,
      timer: setTimeout(lift, LONG_PRESS_MS),
      raf: 0,
      lifted: false,
      moved: false,
      bubbles: false,
      gy: 0
    };
  }

  function lift() {
    if (!lp) return;
    const el = lp.el;
    drag = { id: lp.id, el };
    lp.lifted = true;
    lp.x = lp.lastX;
    lp.y = lp.lastY;
    vibrate(10);
    const r = el.getBoundingClientRect();
    const g = el.cloneNode(true) as HTMLElement;
    g.classList.add("touch-ghost");
    g.style.setProperty("--c", getComputedStyle(el).getPropertyValue("--c"));
    Object.assign(g.style, { width: r.width + "px", left: r.left + "px", top: r.top + "px" });
    lp.gy = lp.y - r.top;
    lp.ghost = g;
    document.body.appendChild(g);
    el.classList.add("dragging");
    host.zone(zonePlace());
  }

  function autoScroll() {
    if (!lp) return;
    cancelAnimationFrame(lp.raf);
    const v = edgeSpeed(lp.lastY);
    if (!v) return;
    const step = () => {
      if (!lp || !lp.lifted) return;
      list.scrollTop += v;
      markDrop(hitAt(lp.lastX, lp.lastY), lp.lastY);
      lp.raf = requestAnimationFrame(step);
    };
    lp.raf = requestAnimationFrame(step);
  }

  /** The ghost becomes the bubbles' chip, still under the same finger. */
  function toBubbles(s: Press, x: number, y: number) {
    s.ghost?.remove();
    cancelAnimationFrame(s.raf);
    endDrag();
    s.lifted = false;
    s.bubbles = true;
    vibrate(10);
    openTagSpace(s.id, "drag");
    chip(x, y, "move");
  }

  function touchmove(e: TouchEvent) {
    if (!lp) return;
    const t = e.touches[0];
    const x = t.clientX;
    const y = t.clientY;
    if (lp.bubbles) {
      e.preventDefault();
      lp.lastX = x;
      lp.lastY = y;
      chip(x, y, "move");
      return;
    }
    if (!lp.lifted) {
      lp.lastX = x;
      lp.lastY = y;
      const g = classify({ dx: x - lp.x, dy: y - lp.y, ms: performance.now() - lp.t0, ended: false, kind: "row" });
      if (g === "swipe" || g === "scroll") {
        clearTimeout(lp.timer);
        lp = null;
      }
      return;
    }
    e.preventDefault();
    if (Math.hypot(x - lp.x, y - lp.y) > MOVE_SLOP) lp.moved = true;
    lp.lastX = x;
    lp.lastY = y;
    if (lp.ghost) lp.ghost.style.top = y - lp.gy + "px";
    if (overZone(x, y)) {
      toBubbles(lp, x, y);
      return;
    }
    markDrop(hitAt(x, y), y);
    autoScroll();
  }

  function endTouch(cancel: boolean) {
    if (!lp) return;
    const s = lp;
    lp = null;
    clearTimeout(s.timer);
    cancelAnimationFrame(s.raf);
    if (s.bubbles) {
      chip(s.lastX, s.lastY, cancel ? "cancel" : "drop");
      return;
    }
    if (!s.lifted) return;
    s.ghost?.remove();
    if (!s.moved && !cancel) {
      endDrag();
      host.rename(s.id);
      return;
    }
    if (!cancel) performDrop();
    endDrag();
  }

  function touchend(e: TouchEvent) {
    if (lp && (lp.lifted || lp.bubbles)) e.preventDefault(); // no click after a lift
    endTouch(false);
  }
  const touchcancel = () => endTouch(true);
  const contextmenu = (e: Event) => {
    if (lp) e.preventDefault();
  };

  const on = <K extends keyof HTMLElementEventMap>(
    t: HTMLElement | Document,
    type: K,
    f: (e: HTMLElementEventMap[K]) => void,
    o?: AddEventListenerOptions
  ) => {
    t.addEventListener(type, f as EventListener, o);
    return () => t.removeEventListener(type, f as EventListener, o);
  };
  const offs = [
    on(list, "dragstart", dragstart),
    on(list, "dragend", endDrag),
    on(document, "dragover", dragover),
    on(document, "drop", drop),
    on(list, "mousedown", mousedown),
    on(list, "click", click, { capture: true }),
    on(list, "touchstart", touchstart, { passive: true }),
    on(list, "touchmove", touchmove, { passive: false }),
    on(list, "touchend", touchend),
    on(list, "touchcancel", touchcancel),
    on(list, "contextmenu", contextmenu)
  ];
  return () => {
    offs.forEach((off) => off());
    cancelHold();
    endTouch(true);
    endDrag();
  };
}
