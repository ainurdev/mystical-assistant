/** What a problem means to the person holding the phone. */
import type { ButlerProblem } from "./client.ts";

export function sayTrouble(p: ButlerProblem, desktop: string): string {
  switch (p.kind) {
    case "unavailable":
      switch (p.why) {
        case "experimental_off": return `Butlers are switched off on ${desktop}. Turn them on there, under Settings, Experimental.`;
        case "not_butler": return "This chat isn't a Butler.";
        case "not_started": return "This Butler runs on another machine, and starts there with your first message.";
        case "butler_offline": return `This Butler lives on another machine, and ${desktop} can't reach it now.`;
        default: return `Mystical on ${desktop} is too old for this. Update it there.`;
      }
    case "unreachable": return `Can't reach ${desktop}.`;
    case "uncertain": return "No answer came back, so it isn't known whether it was done.";
    case "wrong_machine": return `Another machine answered at ${desktop}'s address, so nothing was sent to it. Check the address.`;
    case "address": return `${desktop}'s address needs checking before this phone tries it again.`;
    case "not_paired": return `This phone is no longer paired with ${desktop}.`;
    case "not_found": return `${desktop} doesn't have it, or this phone may not see it.`;
    case "access": return `This phone's access on ${desktop} doesn't include this. It can be changed there, under Settings, Nodes.`;
    case "refused":
      switch (p.why) {
        case "unpaired": return `${desktop} removed this phone. Pair it again to go on.`;
        case "network": return `${desktop} no longer lets this phone in over this network.`;
        case "clock": return `The clocks of ${desktop} and this phone are more than two minutes apart. Set the right time, then try again.`;
        default: return `${desktop} didn't accept this phone's signature.`;
      }
    case "stale": return "It isn't what you saw any more, so nothing was changed.";
    default: return /[.!?]$/.test(p.message) ? p.message : `${p.message}.`;
  }
}
