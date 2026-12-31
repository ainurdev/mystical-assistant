/* The browser's side of the microphone button (shared/dictation/mic.ts): whether this page may use
   a microphone, and asking for it. */

import { Mic as SharedMic, type Host, type MicTarget } from "../../../../../shared/dictation/mic.ts";
import type { Deps } from "../../../../../shared/dictation/recorder.ts";

export type { MicTarget, Note, Stage } from "../../../../../shared/dictation/mic.ts";

const PERM_KEY = "hud-mic-ok", OWN = /\bMystical(Mac|Win|Linux)\//;

/* Whether the browser would ask. Where it can't be read (Safari, WebKitGTK) it is what happened
   last time in this browser. */
let known: boolean | null = null;
const flag = () => { try { return localStorage.getItem(PERM_KEY) === "1"; } catch { return false; } };
export function micAllowed(): boolean { return known ?? flag(); }
export function setAllowed(on: boolean) {
  if (known !== null) known = on;
  try { if (on) localStorage.setItem(PERM_KEY, "1"); else localStorage.removeItem(PERM_KEY); } catch { /* private window */ }
}
export async function watchPermission(): Promise<void> {
  try {
    const p = await navigator.permissions.query({ name: "microphone" as PermissionName });
    // Mystical's own windows answer for the microphone themselves, and some still say "prompt".
    const read = () => { known = p.state === "granted" || (p.state === "prompt" && OWN.test(navigator.userAgent) ? flag() : false); };
    read();
    p.onchange = read;
  } catch { /* not readable here */ }
}

const host: Host = {
  lacks: () => (typeof navigator.mediaDevices?.getUserMedia === "function" ? null : "This window can't use a microphone."),
  allowed: micAllowed,
  async ask() {
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
    setAllowed(true);
  },
  refused: () => setAllowed(false),
  asking: "Your browser asks whether this page may use the microphone.",
};

export class Mic extends SharedMic {
  constructor(to: MicTarget, deps: Deps) { super(to, deps, host); }
}
