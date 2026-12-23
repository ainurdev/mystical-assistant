import { Annotation, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type PluginValue, type ViewUpdate } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { findEmbeds, fitBox, imageName, imageSrc, type Embed, type ImageScope } from "./embeds";
import { dropImage, knownImage, probeImage, shownSrc, worthProbing } from "./imageprobe";

/* The composer's half of images in the chat: `![alt](address)` draws as the image as soon
   as the address is known to load, and stays the characters it was until then or if it
   doesn't, so there's never a broken icon. The document is untouched: it's a source
   editor, and what's sent is what the text says. Same trick as the /command segment
   (MarkdownInput cmdDeco): a replace decoration, atomic, so arrows step over it and
   Backspace takes it whole.

   Stable by construction: the widgets are compared by what they show, so rebuilding the
   set on a keystroke keeps their DOM. Loading is lib/imageprobe's, once per URL, and is
   put off while someone is typing an address, whose every prefix would otherwise be a
   request. A caret already inside the markup keeps it as text until it leaves: an image
   appearing under the caret would throw out the person editing it.

   A click on the image opens it in the viewer the transcript uses (Composer owns it);
   the address and removing it are two small buttons of their own on its corner. */

/** What to wait after a keystroke before asking whether an address loads. */
const TYPING_MS = 280;
export const WIDGET_CAP = 160;

export const setImageScope = StateEffect.define<ImageScope>();
/** A probe came back, or a drawn image stopped loading: draw again. */
const redraw = StateEffect.define<null>();
/** Open the address popover on the embed starting here. */
export const openEmbed = StateEffect.define<number>();
/** Open a picture in the viewer: its TextPic key. */
export const viewPic = StateEffect.define<string>();

/** Mouse, touch and keys on a button in a widget. Down, and the caret and the focus stay
 *  put: an editor that isn't focused doesn't have to be for this to work. */
function onPress(el: HTMLElement, run: () => void) {
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); run(); }
  });
}

const button = (cls: string, label: string, title: string) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.title = title;
  b.setAttribute("aria-label", label);
  return b;
};

/** lucide's pencil and x, the marks the app's other edit and remove buttons wear. */
const icon = (d: string) =>
  `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const PENCIL = icon('<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>');
const CROSS = icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>');
/** Under this the two buttons would cover the image, so they sit beside it. */
const ROOM = { width: 96, height: 44 };

const scopeField = StateField.define<ImageScope>({
  create: () => ({}),
  update: (v, tr) => tr.effects.reduce((a, e) => (e.is(setImageScope) ? e.value : a), v),
});

class EmbedWidget extends WidgetType {
  constructor(readonly address: string, readonly alt: string, readonly url: string,
    readonly width: number, readonly height: number) { super(); }
  eq(o: EmbedWidget) {
    return o.url === this.url && o.alt === this.alt && o.width === this.width && o.height === this.height;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-embed";
    const name = imageName(this.alt, this.address);
    const open = button("cm-embed-open", `Open image ${name}`, this.address);
    const img = document.createElement("img");
    img.src = shownSrc(this.url);
    img.alt = this.alt;
    img.draggable = false;
    img.referrerPolicy = "no-referrer";
    const box = fitBox(this.width, this.height, WIDGET_CAP);
    if (box) { img.width = box.width; img.height = box.height; }
    if (box && (box.width < ROOM.width || box.height < ROOM.height)) el.dataset.small = "";
    // It was there when probed and isn't now: back to the text, never a broken icon.
    img.onerror = () => { dropImage(this.url); view.dispatch({ effects: redraw.of(null) }); };
    open.append(img);
    onPress(open, () => view.dispatch({ effects: viewPic.of(`e${view.posAtDOM(el)}`) }));
    const edit = button("cm-embed-act", `Change the address of ${name}`, "Change the address (Alt+Enter from beside the image)");
    edit.innerHTML = PENCIL;
    onPress(edit, () => view.dispatch({ effects: openEmbed.of(view.posAtDOM(el)) }));
    const rm = button("cm-embed-act", `Remove ${name}`, "Remove the image");
    rm.innerHTML = CROSS;
    onPress(rm, () => {
      const e = embedAtPos(view.state, view.posAtDOM(el));
      // Reached by keyboard, the focus would go down with the button.
      const held = el.contains(document.activeElement);
      if (e) view.dispatch({ changes: { from: e.from, to: e.to }, ...embedEdit });
      if (held) view.focus();
    });
    const acts = document.createElement("span");
    acts.className = "cm-embed-acts";
    acts.append(edit, rm);
    el.append(open, acts);
    // A press between the buttons is the image's too, not a caret move.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    return el;
  }
  // The widget's own events are its own; the editor doesn't place a caret from them.
  ignoreEvent() { return true; }
}

type Drawn = { embeds: Embed[]; deco: DecorationSet };

function draw(state: EditorState, embeds: Embed[]): DecorationSet {
  if (!embeds.length) return Decoration.none;
  const scope = state.field(scopeField);
  const head = state.selection.main.head;
  const b = new RangeSetBuilder<Decoration>();
  for (const e of embeds) {
    const url = imageSrc(e.address, scope);
    const k = url ? knownImage(url) : null;
    if (!url || k?.state !== "ok") continue;
    if (head > e.from && head < e.to) continue;
    b.add(e.from, e.to, Decoration.replace({
      widget: new EmbedWidget(e.address, e.alt, url, k.width, k.height),
    }));
  }
  return b.finish();
}

const embedField = StateField.define<Drawn>({
  create: (state) => {
    const embeds = findEmbeds(state.doc.toString());
    return { embeds, deco: draw(state, embeds) };
  },
  update: (v, tr) => {
    const again = tr.effects.some((e) => e.is(redraw) || e.is(setImageScope));
    if (!tr.docChanged && !tr.selection && !again) return v;
    const embeds = tr.docChanged ? findEmbeds(tr.newDoc.toString()) : v.embeds;
    return { embeds, deco: draw(tr.state, embeds) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f).deco),
  ],
});

class Prober implements PluginValue {
  private timer = 0;
  constructor(readonly view: EditorView) { this.kick(0); }
  update(u: ViewUpdate) {
    const scoped = u.transactions.some((t) => t.effects.some((e) => e.is(setImageScope)));
    if (!u.docChanged && !scoped) return;
    const typing = u.transactions.some((t) => t.isUserEvent("input.type") || t.isUserEvent("delete"));
    this.kick(typing ? TYPING_MS : 0);
  }
  /** Never straight from update(): a view can't be dispatched to while it's updating. */
  private kick(ms: number) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.run(), ms);
  }
  private run() {
    const { view } = this;
    const scope = view.state.field(scopeField);
    for (const e of view.state.field(embedField).embeds) {
      const url = imageSrc(e.address, scope);
      if (!url || !worthProbing(url)) continue;
      void probeImage(url).then((s) => {
        // A miss changes nothing on screen, so it doesn't touch the view at all.
        if (s.state === "ok" && !this.dead) view.dispatch({ effects: redraw.of(null) });
      });
    }
  }
  private dead = false;
  destroy() { this.dead = true; clearTimeout(this.timer); }
}

// ---- where an upload lands -------------------------------------------------
// The image is inserted when the bridge answers, at the place you pasted it, whatever
// was typed in the meantime. The spot rides the document's changes in a field; pastes
// are filled in the order they were made, each next one landing after the last.

/** A pasted image still saving: where it goes, and its own bytes to show there meanwhile. */
type Spot = { id: number; from: number; to: number; preview?: string };

/** The image at its spot while it saves, dimmed: you see what you pasted at once. */
class PendingWidget extends WidgetType {
  constructor(readonly url: string, readonly id: number) { super(); }
  eq(o: PendingWidget) { return o.url === this.url && o.id === this.id; }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-embed cm-embed-pending";
    const open = button("cm-embed-open", "Open image, still saving", "Saving the image…");
    const img = document.createElement("img");
    img.src = this.url;
    img.alt = "";
    img.draggable = false;
    // Sized as the saved image will be (EmbedWidget), so nothing moves when it takes over.
    img.onload = () => {
      const box = fitBox(img.naturalWidth, img.naturalHeight, WIDGET_CAP);
      if (box) { img.width = box.width; img.height = box.height; }
    };
    open.append(img);
    onPress(open, () => view.dispatch({ effects: viewPic.of(`s${this.id}`) }));
    el.append(open);
    return el;
  }
  ignoreEvent() { return true; }
}
export const reserveSpot = StateEffect.define<Spot>();
export const releaseSpot = StateEffect.define<number>();
const fillingSpot = Annotation.define<number>();

const spots = StateField.define<Spot[]>({
  create: () => [],
  update: (list, tr) => {
    const filling = tr.annotation(fillingSpot) !== undefined;
    let next = !tr.docChanged ? list : list.map((s) => {
      // Text typed at an empty spot stays after it, so the image lands where it was
      // pasted; a spot on a selection only ever shrinks. An insert filling the spot
      // pushes any spot sharing its place along behind it.
      const empty = s.from === s.to;
      const from = tr.changes.mapPos(s.from, filling ? 1 : empty ? -1 : 1);
      const to = tr.changes.mapPos(s.to, filling ? 1 : -1);
      return { id: s.id, from, to: Math.max(from, to) };
    });
    for (const e of tr.effects) {
      if (e.is(reserveSpot)) next = [...next, e.value];
      else if (e.is(releaseSpot)) next = next.filter((s) => s.id !== e.value);
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (list) => {
    const shown = list.filter((s) => s.preview).sort((a, b) => a.from - b.from || a.id - b.id);
    if (!shown.length) return Decoration.none;
    const b = new RangeSetBuilder<Decoration>();
    for (const s of shown) b.add(s.from, s.from, Decoration.widget({ widget: new PendingWidget(s.preview!, s.id), side: -1 }));
    return b.finish();
  }),
});

let nextSpot = 1;

/** Hold the place of an image still uploading; `preview` draws it there meanwhile. */
export function holdSpot(view: EditorView, preview?: string): number {
  const id = nextSpot++;
  const { from, to } = view.state.selection.main;
  view.dispatch({ effects: reserveSpot.of({ id, from, to, preview }) });
  return id;
}

export const dropSpot = (view: EditorView, id: number) =>
  view.dispatch({ effects: releaseSpot.of(id) });

/** Its markdown goes in, as one undo step of its own. */
export function fillSpot(view: EditorView, id: number, markdown: string) {
  const s = view.state.field(spots).find((x) => x.id === id);
  if (!s) return;
  const sel = view.state.selection.main;
  // A caret still at the spot moves past the image; one that's moved on is left alone.
  const follow = sel.empty ? sel.head >= s.from && sel.head <= s.to : sel.from === s.from && sel.to === s.to;
  view.dispatch({
    changes: { from: s.from, to: s.to, insert: markdown },
    selection: follow ? { anchor: s.from + markdown.length } : undefined,
    effects: [releaseSpot.of(id), ...(follow ? [EditorView.scrollIntoView(s.from + markdown.length)] : [])],
    annotations: [fillingSpot.of(id), isolateHistory.of("full"), Transaction.userEvent.of("input.paste")],
  });
}

/** A picture on show in the text, as the viewer takes it. `key` says which, by place. */
export type TextPic = { key: string; src: string; name: string };

/** Every picture drawn in the text, in order, one still saving included (its own bytes). */
export function textPics(state: EditorState): TextPic[] {
  const out: (TextPic & { from: number })[] = [];
  for (const s of [...(state.field(spots, false) ?? [])].sort((a, b) => a.id - b.id)) {
    if (s.preview) out.push({ from: s.from, key: `s${s.id}`, src: s.preview, name: "" });
  }
  state.field(embedField, false)?.deco.between(0, state.doc.length, (from, _to, d) => {
    const w = d.spec.widget as EmbedWidget;
    out.push({ from, key: `e${from}`, src: w.url, name: imageName(w.alt, w.address) });
  });
  // Stable, so one saving at an image's own place stays in front of it, as it's drawn.
  return out.sort((a, b) => a.from - b.from).map(({ key, src, name }) => ({ key, src, name }));
}

// ---- reading and editing, for the popover ----------------------------------

export const embedAtPos = (state: EditorState, pos: number) =>
  state.field(embedField).embeds.find((e) => e.from === pos);

/** The drawn image the caret is touching, for Alt+Enter. */
export function drawnAtCaret(state: EditorState): number | null {
  const { head, empty } = state.selection.main;
  if (!empty) return null;
  let at: number | null = null;
  state.field(embedField).deco.between(Math.max(0, head - 1), head + 1, (from, to) => {
    if (from === head || to === head) { at = from; return false; }
  });
  return at;
}

/** The DOM of the widget for the embed starting here, when it's drawn. */
export function widgetAt(view: EditorView, pos: number): HTMLElement | null {
  for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-embed"))) {
    if (view.posAtDOM(el) === pos) return el;
  }
  return null;
}

/** An edit from the popover: its own undo step, not put off like typing. */
export const embedEdit = {
  annotations: [isolateHistory.of("full"), Transaction.userEvent.of("input.paste")],
};

/** Deleting a drawn image is its own undo step, so one Ctrl+Z brings back just it
 *  (history would otherwise fold it into the backspacing around it). */
const isolateDeletes = EditorState.transactionExtender.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("delete")) return null;
  const { deco } = tr.startState.field(embedField);
  let hit = false;
  tr.changes.iterChangedRanges((a, b) => {
    deco.between(a, b, (from, to) => {
      if (from >= a && to <= b) { hit = true; return false; }
    });
  });
  return hit ? { annotations: isolateHistory.of("full") } : null;
});

export function imageEmbeds(): Extension {
  return [scopeField, embedField, spots, isolateDeletes, ViewPlugin.fromClass(Prober)];
}
