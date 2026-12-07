// A finger sliding a note row sideways answers it right in the list: the row fills with
// the answer's color and names it; let go past the threshold and it flies off and counts.
import { app, type Answer } from "../state/app.svelte";
import { rowSwipeActions, type RowAction, type RowActionId } from "../model/rowActions";
import { ICON } from "../ui/icons";
import { leaveCurrent } from "../ui/noteActions";
import { vibrate } from "./drops";

const REACH = 110;
const REACH_SHARE = 0.3;
const SETTLE_MS = 180;
const FLY_MS = 170;

const ANSWER: Record<RowActionId, Answer> = {
  archive: "letGo",
  back: "restore",
  now: "now",
  done: "done",
  snooze: "snooze",
  trash: "trash",
  untrash: "untrash",
  deleteForGood: "deleteForGood",
};

export type Swipe = {
  el: HTMLElement;
  id: string;
  acts: { left?: RowAction; right?: RowAction };
  act: RowAction | null;
  over: boolean;
  dir: string;
};

// a row snapping back, so a new swipe on it can take over before it settles
const settling = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

let flying = false;
/** A row is flying off; a new touch waits for it. */
export const swipeFlying = () => flying;

export function startSwipe(el: HTMLElement, id: string): Swipe | null {
  const n = app.notes.find((x) => x.id === id);
  if (!n) return null;
  clearTimeout(settling.get(el));
  settling.delete(el);
  return { el, id, acts: rowSwipeActions(n), act: null, over: false, dir: "" };
}

/** Slides the row `dx` from where the finger went down. */
export function moveSwipe(s: Swipe, dx: number): void {
  const el = s.el;
  const d = dx < 0 ? "l" : "r";
  const a = (d === "l" ? s.acts.left : s.acts.right) ?? null;
  const str = a ? Math.min(1, Math.abs(dx) / Math.min(REACH, el.offsetWidth * REACH_SHARE)) : 0;
  el.classList.add("swiping");
  el.classList.remove("settle");
  el.style.setProperty("--sx", (a ? dx : dx / 4) + "px");
  el.style.setProperty("--str", String(str));
  if (a) el.style.setProperty("--fate", `var(--t-${a.color})`);
  let lb = el.querySelector<HTMLElement>(":scope > .sw-lbl");
  if (!lb) {
    lb = document.createElement("span");
    lb.className = "sw-lbl";
    el.appendChild(lb);
  }
  if (s.dir !== d || s.act !== a) {
    s.dir = d;
    lb.dataset.d = d;
    lb.innerHTML = a ? ICON[a.icon as keyof typeof ICON] : "";
    if (a) lb.append(Object.assign(document.createElement("span"), { textContent: a.label }));
  }
  s.act = a;
  const over = str >= 1;
  if (over && !s.over) vibrate(8);
  s.over = over;
  el.classList.toggle("go", over);
}

function clear(el: HTMLElement) {
  el.classList.remove("swiping", "settle", "go");
  for (const p of ["--sx", "--str", "--fate"]) el.style.removeProperty(p);
  el.querySelector(":scope > .sw-lbl")?.remove();
}

/** Lets go: past the threshold the row flies off and the answer runs; short of it, it snaps back. */
export function endSwipe(s: Swipe, commit: boolean): void {
  const el = s.el;
  el.classList.add("settle");
  const act = commit && s.over ? s.act : null;
  if (!act) {
    el.classList.remove("go");
    el.style.setProperty("--sx", "0px");
    settling.set(el, setTimeout(() => clear(el), SETTLE_MS));
    return;
  }
  flying = true;
  el.style.setProperty("--sx", (s.dir === "l" ? -1 : 1) * el.offsetWidth + "px");
  setTimeout(() => {
    flying = false;
    leaveCurrent(app, s.id, () => app.answer(s.id, ANSWER[act.id]));
    // the row usually leaves the list; when it stays (search results) it comes back whole
    requestAnimationFrame(() => clear(el));
  }, FLY_MS);
}
