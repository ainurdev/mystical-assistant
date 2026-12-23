/** Showing the words a search found, in the chat: brought into view and lit.
 *
 *  Lit with the CSS Custom Highlight API: ranges the browser paints, so nothing is put in
 *  the DOM React owns, a match can run through bold and code, and no HTML is made out of a
 *  message. Ranges die with the text nodes they're in (a code block redraws once its colours
 *  arrive, a virtualized row unmounts), so Transcript finds them again on every change under
 *  the scroller while a find is up. A browser without the API still gets the scroll, and the
 *  message outlined for a moment (outline). */
import { ckId } from "./checkpoints";
import { EDGE, findSpans } from "./findmatch";
import { getFind, revealKey, type Find } from "./reveal";

const ALL = "ma-find", AT = "ma-find-at";
const BLOCK = /^(?:P|DIV|LI|UL|OL|H[1-6]|PRE|TABLE|TR|TD|TH|BLOCKQUOTE|BR|HR|DETAILS|SUMMARY|SECTION)$/;
/** The bodies of a message. Its header ("Answer", a model's name, a clock) isn't what was searched. */
const BODY = ".md, .pmy-q, .jobplate-prompt";
const CHROME = "button.md-copy, .md-code-lang, .res-head, .pmeta, .ma-in-head, .pmy-row, .jobplate-kl, .res-fold, .msg-pin, [aria-hidden=true]";

/** The message a find names, once it's drawn: a turn's prompt, or the row of its event. */
export function targetOf(f: Find): HTMLElement | null {
  // RunStream's renderEvent leaves the mark right after the row.
  if (f.seq != null) return document.getElementById(ckId(f.turn, revealKey(0, f.seq)))?.previousElementSibling as HTMLElement | null ?? null;
  return document.getElementById(ckId(f.turn))?.querySelector<HTMLElement>(":scope > .dprompt") ?? null;
}

function textOf(root: Element): { nodes: (Text | null)[]; parts: string[] } {
  const nodes: (Text | null)[] = [], parts: string[] = [];
  const edge = () => { if (parts.length && parts[parts.length - 1] !== EDGE) { nodes.push(null); parts.push(EDGE); } };
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { nodes.push(n as Text); parts.push((n as Text).data); return; }
    if (!(n instanceof Element) || n.matches(CHROME)) return;
    const block = BLOCK.test(n.tagName);
    if (block) edge();
    n.childNodes.forEach(walk);
    if (block) edge();
  };
  walk(root);
  return { nodes, parts };
}

/** Every place `q` is drawn in `target`, in reading order. */
export function rangesIn(target: Element, q: string): Range[] {
  const bodies = [...target.querySelectorAll(BODY)].filter((b) => !b.parentElement?.closest(BODY));
  const look = (roots: Element[]) => roots.flatMap((root) => {
    const { nodes, parts } = textOf(root);
    return findSpans(parts, q).flatMap(({ from, to }) => {
      const a = nodes[from[0]], b = nodes[to[0]];
      if (!a || !b) return [];
      const r = document.createRange();
      r.setStart(a, from[1]);
      r.setEnd(b, to[1]);
      return r.getClientRects().length ? [r] : [];   // not drawn: nothing to show
    });
  });
  const found = look(bodies);
  return found.length ? found : look([target]);
}

const registry = () => (typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? CSS.highlights : null);

export function paint(ranges: Range[]): void {
  const reg = registry();
  if (!reg) return;
  if (!ranges.length) { reg.delete(ALL); reg.delete(AT); return; }
  const at = new Highlight(ranges[0]);
  at.priority = 1;
  reg.set(AT, at);
  reg.set(ALL, new Highlight(...ranges.slice(1)));
}

/** The message outlined and fading: which one it is, when its words can't be lit. */
const outline = (el: Element) => void el.animate([{ outline: "1px solid var(--acc)", outlineOffset: "2px" },
  { outline: "1px solid transparent", outlineOffset: "2px" }], { duration: 2400, easing: "ease-in" });

/** Boxes of their own scroll between the words and the chat (a wide code block, a table). */
function sideways(r: Range, scroller: Element): void {
  for (let el = r.startContainer.parentElement; el && el !== scroller; el = el.parentElement) {
    const wide = el.scrollWidth > el.clientWidth + 1, tall = el.scrollHeight > el.clientHeight + 1;
    if (!wide && !tall) continue;
    const s = getComputedStyle(el), box = el.getBoundingClientRect(), at = r.getBoundingClientRect();
    if (wide && /auto|scroll/.test(s.overflowX) && (at.left < box.left || at.right > box.right)) el.scrollLeft += at.left - box.left - el.clientWidth / 3;
    if (tall && /auto|scroll/.test(s.overflowY) && (at.top < box.top || at.bottom > box.bottom)) el.scrollTop += at.top - box.top - el.clientHeight / 3;
  }
}

/** A long answer off screen is skipped at a 60px guess (.vskip-card's content-visibility), so
 *  its row measures short while a range in it reads its true place: aimed there, the view went
 *  past the row, the virtualizer dropped it, and the two chased each other. The message being
 *  aimed at is laid out in full instead. True when something changed: the row re-measures. */
function unskip(target: Element, scroller: Element): boolean {
  let did = false;
  for (let el: Element | null = target; el && el !== scroller; el = el.parentElement) {
    for (const x of el === target ? [el, ...el.children] : [el]) {
      if (!(x instanceof HTMLElement) || getComputedStyle(x).contentVisibility !== "auto") continue;
      x.style.contentVisibility = "visible";
      did = true;
    }
  }
  return did;
}

/** Holds the found words a third of the way down the view until the page stops moving
 *  under them: rows measure, folds open and code colours arrive for a while after a jump.
 *  Your hand on the scroller ends it there. Returns the way to call it off. */
export function settle({ scroller, find, rowTop, hold, missing }: {
  scroller: HTMLElement;
  find: Find;
  /** Where the turn's row starts, while the message itself isn't drawn yet. */
  rowTop: () => number | null;
  /** Called each frame it owns the scroll. */
  hold: () => void;
  /** The message, or the words in it, never drew. */
  missing: () => void;
}): () => void {
  const QUIET = 500, GIVE_UP = 2500, CAP = 6000;
  const t0 = performance.now();
  let raf = 0, moved = t0;
  const stop = () => {
    cancelAnimationFrame(raf);
    for (const e of ["wheel", "touchstart", "pointerdown"]) scroller.removeEventListener(e, stop);
    window.removeEventListener("keydown", key);
  };
  const key = (e: KeyboardEvent) => {
    const field = (e.target as Element | null)?.closest?.("input, textarea, [contenteditable]");
    if (!field && ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) stop();
  };
  const step = () => {
    if (getFind() !== find || !scroller.isConnected) return stop();
    hold();
    const now = performance.now();
    const target = targetOf(find);
    if (target && unskip(target, scroller)) { moved = now; raf = requestAnimationFrame(step); return; }
    const range = target ? rangesIn(target, find.q)[0] : undefined;
    const top = scroller.getBoundingClientRect().top;
    let want: number | null;
    if (range) {
      sideways(range, scroller);
      want = scroller.scrollTop + range.getBoundingClientRect().top - top - scroller.clientHeight * 0.35;
    } else if (target) want = scroller.scrollTop + target.getBoundingClientRect().top - top - 110;
    else want = rowTop();
    if (want != null) {
      want = Math.max(0, Math.min(want, scroller.scrollHeight - scroller.clientHeight));
      if (Math.abs(want - scroller.scrollTop) > 1.5) { scroller.scrollTop = want; moved = now; }
    }
    if (!range && now - t0 > GIVE_UP) {
      stop();
      if (target) outline(target);
      return missing();
    }
    if (range && (now - moved > QUIET || now - t0 > CAP)) {
      if (!registry()) outline(target!);
      return stop();
    }
    raf = requestAnimationFrame(step);
  };
  for (const e of ["wheel", "touchstart", "pointerdown"]) scroller.addEventListener(e, stop, { passive: true });
  window.addEventListener("keydown", key);
  step();
  return stop;
}
