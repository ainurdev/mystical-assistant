// The provider picker (docs/superpowers/specs/provider-picker.md): Claude, Kimi or
// Codex for a chat. A pick is a provider; the bridge answers which profile that
// binds (bridge/profiles.for_provider, made if none), and the PROFILE path binds
// it, the switch dialog and the handoff included. Pure, so it is checked alone.
import type { AcpPreset } from "../api";

export interface ProviderRow { id: string; label: string }

/** What the picker offers: the bridge's list (ProfilesInfo.providers), else on an
 *  older bridge Claude plus each installed preset, as the bridge would answer. */
export function providerRows(fromBridge?: ProviderRow[] | null, presets?: AcpPreset[] | null): ProviderRow[] {
  if (fromBridge?.length) return fromBridge;
  return [{ id: "claude", label: "Claude" }, ...(presets ?? []).filter((p) => p.installed).map((p) => ({ id: p.id, label: p.label }))];
}

/** Why the provider can't change right now, or null. Same order the bridge refuses
 *  in (profiles.bind): a running turn first, since it clears by itself. */
export function providerLock(o: { running: boolean; turns: number; multiOn: boolean; helper?: boolean; node?: string | null }): string | null {
  if (o.helper) return "A helper stays on the provider it was started on";
  if (o.node) return "This chat runs on another machine: pick from its profiles";
  if (o.running) return "Switch after this turn";
  if (o.turns > 0 && !o.multiOn) return "Turn on Experimental to move a chat between providers";
  return null;
}
