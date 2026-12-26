/**
 * From the palette to the open chat's own Model step: which model was looked for, once.
 *
 * Only the controls of exactly that chat on that desktop can take it, only right away, and one time.
 * It changes no model. A request nobody took is worth nothing two seconds later, so a chat opened
 * afterwards can't find one.
 */
export interface ModelAsk { nodeId: string; chatId: string; agent: string; account: string; model: string }
export interface ModelHandoff {
  get(): ModelAsk | null;
  subscribe(changed: () => void): () => void;
  ask(a: ModelAsk): void;
  /** The model to show, or null. Taken, too late or for another agent, it is gone. */
  take(nodeId: string, chatId: string): ModelAsk | null;
  /** That desktop was unpaired, or paired anew. Null: all. */
  forget(nodeId: string | null): void;
}
export const TAKE_MS = 2000;

export function createModelHandoff(now: () => number = Date.now): ModelHandoff {
  let is: ModelAsk | null = null, at = 0;
  const heard = new Set<() => void>(), set = (a: ModelAsk | null) => { if (is !== a) { is = a; heard.forEach((f) => f()); } };
  return {
    get: () => is,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    ask(a) { at = now(); set({ ...a }); },
    take(nodeId, chatId) {
      const a = is, late = Math.abs(now() - at) > TAKE_MS;
      if (!a || (!late && (a.nodeId !== nodeId || a.chatId !== chatId))) return null;
      set(null);
      return late ? null : a;
    },
    forget(nodeId) { if (nodeId === null || is?.nodeId === nodeId) set(null); },
  };
}
