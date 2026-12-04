/* SETTINGS ▸ APPEARANCE ▸ TAB STRIP: one tile per look, each the real Tab
 * strip (TabStrip.tsx) over a slice of the box, inside a `.mainarea` with that
 * look's data-look — so it is drawn by the same index.css rules as the Main
 * area, in the theme you are on, and changes with it live, the way the theme
 * cards show their palette.
 *
 * The tabs are made up (a pinned one at work, the open one asking you, one
 * finished and unread, one parked) so every ring and the pin mark show. The
 * strip inside is inert: a click anywhere on a tile picks its look. The tile is
 * a div with the button role, not a <button>, because the strip holds buttons
 * of its own and a button can't hold another. */
import type { CSSProperties, KeyboardEvent } from "react";
import type { SessionBrief } from "../../api";
import { SV, SV_DONE, type StateView } from "../../lib/lanes";
import { STRIP_LOOKS, type StripLook } from "../../lib/theme";
import { TabStrip } from "./TabStrip";

const LOOK: Record<StripLook, { label: string; hint: string }> = {
  joined: { label: "JOINED", hint: "the open tab and the chat are one shape" },
  cards: { label: "CARDS", hint: "every tab a card, the open one lit" },
  bare: { label: "BARE", hint: "type and the ring, nothing else" },
};

type Sample = { id: string; title: string; project: string; model: string; perm: string; pinned: boolean; view: StateView };
const SAMPLES: Sample[] = [
  { id: "pv-pin", title: "Nightly backups", project: "homelab", model: "Sonnet 5.5", perm: "auto", pinned: true, view: SV.working },
  { id: "pv-open", title: "Tabs in the Main area", project: "mystical-assistant", model: "Opus 5.5", perm: "acceptEdits", pinned: false, view: SV.asking },
  { id: "pv-done", title: "Fix the login redirect", project: "rivendell", model: "Opus 5.5", perm: "default", pinned: false, view: SV_DONE },
  { id: "pv-park", title: "Weekly report", project: "apex", model: "Haiku 5.5", perm: "plan", pinned: false, view: SV.parked },
];
const TABS = SAMPLES.map((s) => ({ session: s.id, pinned: s.pinned }));
const BY_ID = new Map(SAMPLES.map((s) => [s.id, s]));
// Only what TabStrip reads off a brief; the rest of a session isn't drawn here.
const BRIEFS = new Map(SAMPLES.map((s) => [s.id, { id: s.id, title: s.title, project: s.project } as unknown as SessionBrief]));
const none = () => {};

export function TabStripPreview({ value, onPick }: { value: StripLook; onPick: (l: StripLook) => void }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {STRIP_LOOKS.map((look) => {
        const on = value === look;
        const pick = () => onPick(look);
        const key = (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } };
        return (
          <div key={look} role="button" tabIndex={0} aria-pressed={on} onClick={pick} onKeyDown={key}
            style={{ cursor: "pointer", overflow: "hidden", display: "flex", flexDirection: "column",
                     border: `1px solid ${on ? "var(--acc)" : "color-mix(in srgb, var(--acc) 14%, transparent)"}`,
                     background: on ? "color-mix(in srgb, var(--acc) 8%, transparent)" : "var(--panel3)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "8px 11px 7px" }}>
              <span style={{ flex: "none", fontSize: "var(--t10)", letterSpacing: 1.6, color: on ? "var(--txb)" : "var(--txh)" }}>{LOOK[look].label}</span>
              {on && <span style={{ flex: "none", fontSize: "var(--t7)", letterSpacing: 1, color: "var(--acc-on)", background: "var(--acc)", padding: "1px 5px" }}>ON</span>}
              <span style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: "var(--t9)", color: "var(--txl)", lineHeight: 1.35 }}>{LOOK[look].hint}</span>
            </div>
            {/* The shell's own ground under the strip, as in the window. */}
            <div inert className="mainarea" data-look={look}
              style={{ pointerEvents: "none", background: "var(--canvas)", paddingTop: 6 } as CSSProperties}>
              <TabStrip tabs={TABS} open="pv-open" keep={false}
                briefOf={(id) => BRIEFS.get(id)} viewOf={(b) => BY_ID.get(b.id)!.view}
                picksOf={(b) => ({ model: BY_ID.get(b.id)!.model, perm: BY_ID.get(b.id)!.perm })}
                onShow={none} onClose={none} onMove={none} onNew={none} />
              <div style={{ height: "calc(var(--fsu, 1px) * 34)", background: "var(--mt-box)" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
