// A finger in the list: long-press lifts a note row or a project header; carry it to a
// drop, or (a note) into the Tag zone, where the same finger drives the bubbles' chip.
// Letting go without moving renames in place. Sliding a note row sideways swipes it (swipe.ts).
import { app } from "../state/app.svelte";
import { classify, LONG_PRESS_MS } from "./classify";
import { chip, openTagSpace, vibrate, type Drops, type ListDragHost } from "./drops";
import { endSwipe, moveSwipe, startSwipe, swipeFlying, type Swipe } from "./swipe";

const MOVE_SLOP = 6;
const ZONE_REACH = 10;

type Press = {
  el: HTMLElement;
  kind: "note" | "proj";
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
  swipe?: Swipe | null;
};

// what's under the finger, looking through the toast, the + button and the ghost
const hitAt = (x: number, y: number) =>
  document.elementsFromPoint(x, y).find((el) => !el.closest(".toast, .fab, .touch-ghost")) ?? null;

const overZone = (x: number, y: number) => {
  const r = document.querySelector("[data-tagzone]")?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom + ZONE_REACH;
};

export function installTouchDrag(list: HTMLElement, drops: Drops, host: ListDragHost): () => void {
  let lp: Press | null = null;

  function touchstart(e: TouchEvent) {
    endTouch(true);
    if (e.touches.length !== 1 || swipeFlying()) return;
    const target = e.target as Element;
    if (target.closest("input, button")) return;
    const row = target.closest<HTMLElement>(".item[data-id]");
    const head = app.ui.view === "notes" ? target.closest<HTMLElement>(".proj[data-tag]") : null;
    const el = row ?? head;
    if (!el) return;
    const t = e.touches[0];
    lp = {
      el,
      kind: row ? "note" : "proj",
      id: row ? row.dataset.id! : head!.dataset.tag!,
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
      gy: 0,
    };
    // on the window, so the press survives the row being drawn again
    addEventListener("touchmove", touchmove, { passive: false });
    addEventListener("touchend", touchend);
    addEventListener("touchcancel", touchcancel);
  }

  function lift() {
    if (!lp) return;
    const el = lp.el;
    drops.begin({ kind: lp.kind, id: lp.id, el });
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
    drops.showZone();
  }

  function autoScroll() {
    if (!lp) return;
    cancelAnimationFrame(lp.raf);
    const v = drops.edgeSpeed(lp.lastY);
    if (!v) return;
    const step = () => {
      if (!lp || !lp.lifted) return;
      list.scrollTop += v;
      drops.mark(hitAt(lp.lastX, lp.lastY), lp.lastY);
      lp.raf = requestAnimationFrame(step);
    };
    lp.raf = requestAnimationFrame(step);
  }

  /** The ghost becomes the bubbles' chip, still under the same finger. */
  function toBubbles(s: Press, x: number, y: number) {
    s.ghost?.remove();
    cancelAnimationFrame(s.raf);
    drops.end();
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
    if (lp.swipe) {
      e.preventDefault();
      moveSwipe(lp.swipe, x - lp.x);
      return;
    }
    if (!lp.lifted) {
      lp.lastX = x;
      lp.lastY = y;
      const kind = lp.kind === "note" ? "row" : "project";
      const g = classify({ dx: x - lp.x, dy: y - lp.y, ms: performance.now() - lp.t0, ended: false, kind });
      if (g === "swipe") {
        clearTimeout(lp.timer);
        lp.swipe = startSwipe(lp.el, lp.id);
        if (!lp.swipe) return endTouch(true);
        e.preventDefault();
        moveSwipe(lp.swipe, x - lp.x);
      } else if (g === "scroll") endTouch(true);
      return;
    }
    e.preventDefault();
    if (Math.hypot(x - lp.x, y - lp.y) > MOVE_SLOP) lp.moved = true;
    lp.lastX = x;
    lp.lastY = y;
    if (lp.ghost) lp.ghost.style.top = y - lp.gy + "px";
    if (lp.kind === "note" && overZone(x, y)) {
      toBubbles(lp, x, y);
      return;
    }
    drops.mark(hitAt(x, y), y);
    autoScroll();
  }

  function endTouch(cancel: boolean) {
    if (!lp) return;
    const s = lp;
    lp = null;
    removeEventListener("touchmove", touchmove);
    removeEventListener("touchend", touchend);
    removeEventListener("touchcancel", touchcancel);
    clearTimeout(s.timer);
    cancelAnimationFrame(s.raf);
    if (s.swipe) {
      endSwipe(s.swipe, !cancel);
      return;
    }
    if (s.bubbles) {
      chip(s.lastX, s.lastY, cancel ? "cancel" : "drop");
      return;
    }
    if (!s.lifted) return;
    s.ghost?.remove();
    if (!s.moved && !cancel) {
      drops.end();
      if (s.kind === "note") host.rename(s.id);
      else host.renameTag(s.id);
      return;
    }
    if (!cancel) drops.perform();
    drops.end();
  }

  function touchend(e: TouchEvent) {
    if (lp && (lp.lifted || lp.bubbles || lp.swipe)) e.preventDefault(); // no click after a lift or swipe
    endTouch(false);
  }
  const touchcancel = () => endTouch(true);
  const contextmenu = (e: Event) => {
    if (lp) e.preventDefault();
  };

  list.addEventListener("touchstart", touchstart, { passive: true });
  list.addEventListener("contextmenu", contextmenu);
  return () => {
    list.removeEventListener("touchstart", touchstart);
    list.removeEventListener("contextmenu", contextmenu);
    endTouch(true);
  };
}
