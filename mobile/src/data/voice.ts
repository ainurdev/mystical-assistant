/**
 * The way voice input reaches a desktop: its own requests and nothing else, as data/shares.ts does for the team shares.
 * What answers them is a setting, a pass for one recording or its words, never a chat's or a rule. Which chat a recording
 * belongs to is only named, and the desktop checks that this phone may see it.
 */
import type { NodeLink } from "../../../shared/node/index.ts";

const OWN = /^\/node\/api\/dictation(?:\/[a-z]+)?(?:\?[^#]*)?$/;
const no = () => Promise.reject(Object.assign(new Error("voice input doesn't ask that"), { code: "not_sent" }));

/** `quiet`: quietLink(…), which lets a recording leave only for the place that writes it out. */
export function voiceLink(quiet: NodeLink): NodeLink {
  return {
    request: (r) => (OWN.test(r.path) ? quiet.request(r) : no()),
    ...(quiet.upload ? { upload: (r: Parameters<NonNullable<NodeLink["upload"]>>[0]) => (OWN.test(r.path) ? quiet.upload!(r) : no()) } : {}),
  };
}
