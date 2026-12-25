/** What a person reads before a passage is sent, and why nothing came of it. No word of the passage is in here. */
import type { Action, Language, Proposal, Why } from "./ask.ts";

/** Codes the desktop takes: two or three letters and no region. */
export const LANGUAGES: readonly Language[] = [
  ["en", "English"], ["ar", "Arabic"], ["bn", "Bengali"], ["zh", "Chinese"], ["cs", "Czech"], ["da", "Danish"], ["nl", "Dutch"], ["fi", "Finnish"], ["fr", "French"], ["de", "German"],
  ["el", "Greek"], ["he", "Hebrew"], ["hi", "Hindi"], ["hu", "Hungarian"], ["id", "Indonesian"], ["it", "Italian"], ["ja", "Japanese"], ["ko", "Korean"], ["no", "Norwegian"], ["fa", "Persian"],
  ["pl", "Polish"], ["pt", "Portuguese"], ["ro", "Romanian"], ["ru", "Russian"], ["es", "Spanish"], ["sv", "Swedish"], ["th", "Thai"], ["tr", "Turkish"], ["uk", "Ukrainian"], ["ur", "Urdu"], ["vi", "Vietnamese"],
].map(([code, name]) => ({ code: code!, name: name! }));
/** The phone's own language, else English. "nb-NO" is Norwegian. */
export function languageOf(locale: string | null | undefined): Language {
  const first = (locale ?? "").toLowerCase().split(/[-_]/)[0] ?? "", code = first === "nb" || first === "nn" ? "no" : first;
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0]!;
}

export const doing = ({ action, language }: Pick<Proposal, "action" | "language">): string => (action === "explain" ? "Explain" : `Translate into ${language?.name ?? "another language"}`);
export const countOf = (n: number): string => `${n} ${n === 1 ? "character" : "characters"}`;

/** Before the yes: what it uses and what stays behind. chat_aside.py, runner.run_blocking, aifeatures.py and native.py at 89bc66d1. */
export const costOf = (desktop: string): string => `${desktop} asks Claude Haiku once, on that computer's default Claude login, whichever agent this chat uses. It counts toward that login's usage and may cost money. Mystical puts one call at about 33,000 tokens.`;
export const keptOf = (desktop: string): string => `${desktop} keeps a copy of these words and of the answer in Claude's own records on that computer. Nothing is added to this chat, and this phone keeps nothing.`;

/** `again`: looking once more can help. That only reads. */
export function sayWhy(why: Why, desktop: string, action: Action | null = null): { text: string; again: boolean } {
  const it = action === "explain" ? "Explain" : action === "translate" ? "Translate" : "Explain and Translate";
  const say = (text: string, again = false) => ({ text, again });
  switch (why) {
    case "offline": return say(`Can't reach ${desktop}. Nothing was sent.`, true);
    case "level": return say(`This needs full access to ${desktop}. You can change that on ${desktop}, under Settings, Nodes.`);
    case "other_machine": return say(`This chat belongs to another machine, so ${desktop} isn't asked about it. Open it there.`);
    case "origin": return say("This app can't tell whose chat this is, so nothing of it is sent.");
    case "experimental": return say(`Experimental features are off on ${desktop}. Turn them on there, under Settings, Experimental.`, true);
    case "off": return say(`${it} is off on ${desktop}, or its Mystical is too old for it. Turn it on there, under Settings, AI.`, true);
    case "changed": return say(`This answer, or the chat it is in, isn't on ${desktop} as it was shown here. Nothing was sent. Go back to the chat and start from there.`);
    case "no_chat": return say(`${desktop} doesn't have this chat now.`, true);
    case "late": return say("The app was away, or its access changed. Start again from the chat.");
    case "busy": return say(`${desktop} is still working on the last one. Wait for it, so that you don't pay twice.`);
    case "unread": return say(`${desktop} gave an answer this app can't read. Nothing was sent.`, true);
    case "empty": return say("Pick some words first.");
    case "long": return say("That is more than 2,000 characters. Pick less.");
    case "odd": return say("There are signs in this passage that can't be sent. Pick other words.");
    case "language": return say("Pick a language first.");
    case "wrong_machine": return say(`Another machine answers at ${desktop}'s address. Nothing was sent.`);
    case "not_paired": return say(`This phone isn't paired with ${desktop}.`);
    case "address": return say(`Check ${desktop}'s address first.`);
    case "refused": return say(`${desktop} didn't let this phone in just now.`, true);
    case "removed": return say(`${desktop} removed this phone. Pair it again to go on.`);
    case "shut": return say(`${desktop} turned it down: ${it} was just switched off there, or this phone's access changed.`, true);
    case "not_taken": return say(`${desktop} didn't take this passage.`);
    case "failed": return say(`${desktop} asked, and got no usable answer. That may still count toward its usage.`);
    case "uncertain": return say(`No answer came back, so it isn't known whether ${desktop} asked. It may have counted. Nothing is sent again unless you confirm it again.`);
    case "unreadable": return say(`${desktop} answered in a way this app can't read. It may have counted.`);
  }
}
