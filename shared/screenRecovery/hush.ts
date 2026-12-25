/**
 * Keeps the text of an error out of the phone's log.
 *
 * React Native logs every error a boundary catches, in a release too: what was thrown goes to its
 * handlers (ErrorHandlers.js), and from there its message, stack and own fields to the console and
 * to native code. A message can quote what was being drawn. The handlers are React Native's own, and
 * one for the whole app isn't ours to set.
 *
 * But a boundary that fails itself hands on its own error, and React forgets the first: it logs only
 * for a boundary that stays. So an inner one meets whatever was thrown and throws a ScreenFault in its
 * place (Sieve in ScreenRecovery.tsx). The original isn't read, changed or kept, so it may be frozen,
 * a string, or an object the rest of the app still uses.
 */
export const HUSHED = "A screen failed to draw. Its text is left out.";

export class ScreenFault extends Error {
  constructor() { super(HUSHED); this.name = "ScreenFault"; }
}
