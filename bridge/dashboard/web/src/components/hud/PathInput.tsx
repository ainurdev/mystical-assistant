/** A folder path field that helps: NEW PROJECT's FOLDER and CLONE-into fields.
 *
 *  Empty and focused, it offers the folders of projects you have sessions in and
 *  the repos in your projects folder that have none yet. Typing lists the
 *  subfolders of the folder you've named so far, with the top one's rest as a
 *  ghost after the caret (Tab takes it and adds "/", so the next level lists).
 *  Under the field, one line from the bridge's own plan (bridge/pathhints.py →
 *  newproject) says what the create call will find there, so the line and the
 *  notices it later asks a yes for agree.
 *
 *  Reads are debounced and numbered: a slow answer for "~/D" never replaces the
 *  one for "~/Doc". A bridge older than the route (404) leaves a plain field and
 *  says so in the list, rather than breaking the form. Key rules: lib/pathcomplete. */
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { api } from "../../api";
import type { PathHint, PathStatus } from "../../api";
import { accepted, firstHighlight, ghostFor, keyAct, lastSegment, matchRange, moved, rowMeta } from "../../lib/pathcomplete";

interface Props {
  value: string;
  onChange: (v: string) => void;
  kind: "folder" | "clone";
  placeholder: string;
  ariaLabel: string;
  autoFocus?: boolean;
  /** The form's `field` style, so this reads as one of its inputs. */
  style: CSSProperties;
  wrapStyle?: CSSProperties;
}

const DEBOUNCE_MS = 120;

const STATUS_COLOR: Record<string, string> = { ok: "var(--ok)", warn: "var(--warn)", new: "var(--info)", err: "var(--err)" };

function FolderIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M1.5 3.5h4.2l1.5 1.6h7.3v7.4h-13z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function PathInput({ value, onChange, kind, placeholder, ariaLabel, autoFocus, style, wrapStyle }: Props) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [items, setItems] = useState<PathHint[]>([]);
  const [suggest, setSuggest] = useState<{ recent: PathHint[]; fresh: PathHint[] } | null>(null);
  const [status, setStatus] = useState<PathStatus | null>(null);
  const [hi, setHi] = useState(-1);
  const [old, setOld] = useState(false);          // the running bridge has no /local/paths
  const [atEnd, setAtEnd] = useState(true);       // caret at the end: where a ghost can go
  const [fits, setFits] = useState(true);         // the text doesn't scroll: the ghost lines up
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const empty = !value.trim();
  const rows: PathHint[] = empty ? (suggest ? [...suggest.recent, ...suggest.fresh] : []) : items;

  // Every value change reads its folder; only the newest answer lands.
  useEffect(() => {
    const n = ++seq.current;
    if (empty) {
      setItems([]); setStatus(null); setHi(-1);
      return;
    }
    const t = window.setTimeout(() => {
      api.paths(value, kind).then((r) => {
        if (n !== seq.current) return;
        setItems(r.items); setStatus(r.status); setHi(firstHighlight(value, r.items.length)); setOld(false);
      }).catch((e: Error & { status?: number }) => {
        if (n !== seq.current) return;
        setItems([]); setStatus(null); setHi(-1);
        if (e.status === 404) setOld(true);
      });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [value, kind, empty]);

  // The empty field's offer, read once a focus asks for it.
  useEffect(() => {
    if (!focused || !empty || suggest) return;
    let live = true;
    api.pathSuggest().then((r) => { if (live) setSuggest(r); })
      .catch((e: Error & { status?: number }) => { if (live && e.status === 404) setOld(true); });
    return () => { live = false; };
  }, [focused, empty, suggest]);

  useEffect(() => {
    const el = input.current;
    if (el) setFits(el.scrollWidth <= el.clientWidth + 1);
  }, [value]);

  const ghost = focused && open && atEnd && fits && hi <= 0 ? ghostFor(value, items[0]) : "";
  const shown = open && focused && (rows.length > 0 || old);

  function take(path: string, more: boolean) {
    onChange(path);
    setOpen(more);
    setHi(-1);
    setAtEnd(true);
    // The caret to the end, after React writes the value.
    requestAnimationFrame(() => {
      const el = input.current;
      if (el) { el.setSelectionRange(el.value.length, el.value.length); el.scrollLeft = el.scrollWidth; }
    });
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    const act = keyAct(e.key, { open: shown, hi, count: rows.length, ghost, shift: e.shiftKey, mod: e.altKey || e.ctrlKey || e.metaKey });
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    if (act === "accept") take(accepted(rows[hi >= 0 ? hi : 0]), true);
    else if (act === "next") setHi(moved(hi, 1, rows.length));
    else if (act === "prev") setHi(moved(hi, -1, rows.length));
    else if (act === "pick") take(rows[hi].path, false);
    else if (act === "close") setOpen(false);
    else if (act === "open") setOpen(true);
  }

  const caret = () => {
    const el = input.current;
    if (el) setAtEnd(el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
  };

  // While the list offers matches, a path that isn't there yet is just half-typed.
  const line = status && status.note && !(shown && items.length && (status.level === "new" || status.level === "err")) ? status : null;
  const seg = lastSegment(value);
  const opt = (i: number) => `${listId}-o${i}`;

  const head = (text: string) => (
    <div style={{ padding: "6px 9px 3px", fontSize: "var(--t85)", letterSpacing: 1.5, color: "var(--txd)" }}>{text}</div>
  );
  const rowEl = (r: PathHint, i: number) => {
    const m = empty ? null : matchRange(r, seg);
    const on = i === hi;
    return (
      <div
        key={`${i}:${r.path}`} id={opt(i)} role="option" aria-selected={on}
        onMouseDown={(e) => { e.preventDefault(); take(r.path, false); }}
        onMouseEnter={() => setHi(i)}
        style={{ display: "flex", alignItems: "center", gap: 7, padding: "5px 9px", cursor: "pointer",
                 background: on ? "color-mix(in srgb, var(--info) 14%, transparent)" : "transparent",
                 color: on ? "var(--txb)" : "var(--txh)" }}
      >
        <span style={{ color: r.git ? "var(--info)" : "var(--txd)", display: "grid" }}><FolderIcon /></span>
        {/* rtl + <bdi>: a long path loses its start to the ellipsis, never the folder's name. */}
        <span title={r.path} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "rtl", textAlign: "left" }}>
          <bdi>{m ? <>{r.path.slice(0, m[0])}<span style={{ color: "var(--acc)" }}>{r.path.slice(m[0], m[1])}</span>{r.path.slice(m[1])}</> : r.path}</bdi>
        </span>
        <span style={{ flex: "none", fontSize: "var(--t9)", color: "var(--txl)" }}>{rowMeta(r)}</span>
      </div>
    );
  };

  const nRecent = empty && suggest ? suggest.recent.length : 0;

  return (
    <div style={{ position: "relative", ...wrapStyle }}>
      <div style={{ position: "relative" }}>
        <input
          ref={input} value={value} spellCheck={false} autoComplete="off" autoFocus={autoFocus}
          placeholder={placeholder} aria-label={ariaLabel}
          role="combobox" aria-expanded={shown} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={shown && hi >= 0 ? opt(hi) : undefined}
          onChange={(e) => { onChange(e.target.value); setOpen(true); setAtEnd(e.target.selectionStart === e.target.value.length); }}
          onFocus={() => { setFocused(true); setOpen(true); }}
          onBlur={() => { setFocused(false); setOpen(false); }}
          onKeyDown={onKey} onKeyUp={caret} onClick={caret} onSelect={caret}
          style={style}
        />
        {ghost && (
          // The same box and font as the input, the typed part invisible, the rest dim.
          <div aria-hidden="true" style={{ ...style, position: "absolute", inset: 0, background: "transparent", borderColor: "transparent",
                                           pointerEvents: "none", whiteSpace: "pre", overflow: "hidden" }}>
            <span style={{ visibility: "hidden" }}>{value}</span>
            <span style={{ color: "var(--txl)", opacity: 0.7 }}>{ghost}</span>
          </div>
        )}
        {shown && (
          <div
            id={listId} role="listbox" aria-label={`${ariaLabel} suggestions`}
            style={{ position: "absolute", left: 0, right: 0, top: "100%", marginTop: 2, zIndex: 30,
                     background: "var(--panel)", border: "1px solid color-mix(in srgb, var(--info) 30%, transparent)",
                     boxShadow: "0 8px 24px rgba(0,0,0,.45)", fontFamily: "'JetBrains Mono',monospace", fontSize: "var(--t11)",
                     maxHeight: 300, overflowY: "auto" }}
          >
            {old ? (
              <div style={{ padding: "7px 9px", fontSize: "var(--t10)", color: "var(--warn)" }}>
                Path hints need a newer bridge. Press ⟳ (right rail) to make it live.
              </div>
            ) : empty ? (
              <>
                {nRecent > 0 && head("RECENT")}
                {suggest!.recent.map((r, i) => rowEl(r, i))}
                {suggest!.fresh.length > 0 && head("IN YOUR PROJECTS FOLDER · NOT ADDED YET")}
                {suggest!.fresh.map((r, i) => rowEl(r, nRecent + i))}
              </>
            ) : items.map((r, i) => rowEl(r, i))}
            {!old && (
              <div style={{ borderTop: "1px solid color-mix(in srgb, var(--info) 15%, transparent)", padding: "4px 9px",
                            fontSize: "var(--t85)", color: "var(--txd)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                Tab complete · ↑↓ move · ⏎ pick · Esc close
              </div>
            )}
          </div>
        )}
      </div>
      {line && (
        <div role="status" style={{ marginTop: 4, fontSize: "var(--t10)", lineHeight: 1.5, color: STATUS_COLOR[line.level] ?? "var(--txl)",
                                    overflowWrap: "anywhere" }}>
          {line.note}
        </div>
      )}
    </div>
  );
}
