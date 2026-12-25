/** What the phone says about a project's next steps. */
import type { StepsProblem } from "./client.ts";

export const EFFORT = { small: "Small", medium: "Medium", large: "Large" } as const;

export function sayStepsProblem(p: StepsProblem, desktop: string): string {
  switch (p.kind) {
    case "access": return `This needs full access. ${desktop} doesn't give it to this phone. You can change that on ${desktop}, or use Next up there.`;
    case "refused": return p.why === "unpaired" ? `${desktop} no longer has this phone on its list.` : `${desktop} refused this phone: ${p.message}.`;
    case "unavailable": return `${desktop} doesn't have next steps for one project. Use Next up there, or update Mystical on it.`;
    case "off": return `Next up is switched off on ${desktop}. Its owner can turn it on there, in Settings ▸ AI.`;
    case "not_found": return `This project isn't on ${desktop} any more.`;
    case "unreachable": return `${desktop} can't be reached. Nothing was sent.`;
    case "stale": case "desk": return p.message;
    default: return `${desktop} couldn't answer: ${p.message}.`;
  }
}

/** `at` by the desktop's clock, `now` by the phone's, both in seconds. */
export function sayAge(at: number | null, now: number): string {
  if (at === null) return "never";
  const m = Math.round((now - at) / 60);
  // The two clocks differ: no age is better than a wrong one.
  if (m < -5) return "at a time this phone can't place";
  if (m < 1) return "just now";
  const say = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"} ago`;
  return m < 60 ? say(m, "minute") : m < 60 * 36 ? say(Math.round(m / 60), "hour") : say(Math.round(m / 1440), "day");
}

export const say = {
  title: "Next steps",
  row: (desktop: string) => `What ${desktop} last suggested for this project`,
  only: (desktop: string) => `Only this project's main checkout. The list across all projects is Next up on ${desktop}.`,
  level: (desktop: string) => sayStepsProblem({ kind: "access", message: "" }, desktop),
  reading: (desktop: string) => `Asking ${desktop}…`,
  never: (desktop: string) => `${desktop} hasn't looked at this project yet.`,
  empty: "The last look found nothing to do next.",
  left: (n: number) => `${n === 1 ? "1 suggestion isn't" : `${n} suggestions aren't`} shown: unreadable, or about another folder. See Next up on the desktop.`,
  offline: (desktop: string) => `${desktop} isn't connected. This is what this phone read before.`,
  from: "Written by an agent, or taken from an issue or an old prompt. Read it before you use it.",
  startNote: (desktop: string) => `Nothing is sent now. These words go into a new chat on ${desktop}, where you can change them and choose how it runs. That chat costs what any chat costs, once you press Start.`,
  main: "It works in the main checkout, beside whatever else works there.",
  looking: (desktop: string) => `${desktop} is looking now. It can take a few minutes. Read again to see whether it is done.`,
  again: (desktop: string) => `For a new look, open Next up on ${desktop} from its command palette and press REFRESH. That runs a paid agent in each project used there lately that has changed, not only in this one.`,
  why: (desktop: string) => `This phone can't start one: ${desktop} can't make sure that the agent runs in this project and in the folder you see here.`,
} as const;
