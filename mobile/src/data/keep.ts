/** Settings of this phone: how you left the sidebar, and the theme. Chats keep their own (shared/sessions/shelf.ts). */
import type { KeyValue } from "../../../shared/sessions/index.ts";

export interface Keep {
  /** The stored value, or null when there is none or it can't be read. */
  load(key: string): Promise<unknown>;
  save(key: string, value: unknown): Promise<void>;
}

export const keepIn = (storage: KeyValue): Keep => ({
  async load(key) {
    try { return JSON.parse((await storage.getItem(`mystical.${key}`)) ?? "null"); } catch { return null; }
  },
  save: (key, value) => storage.setItem(`mystical.${key}`, JSON.stringify(value)),
});
