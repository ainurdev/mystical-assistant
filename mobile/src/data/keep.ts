/** What the phone itself remembers: how you left the sidebar, the theme, and the ids of the chats
 *  it started. No chat text besides a message whose sending is unclear, and never a secret. */
import AsyncStorage from "@react-native-async-storage/async-storage";

export interface Keep {
  /** The stored value, or null when there is none or it can't be read. */
  load(key: string): Promise<unknown>;
  save(key: string, value: unknown): Promise<void>;
}

/** `space` keeps a development world's leftovers out of the real app's. */
export const phoneKeep = (space = "mystical"): Keep => ({
  async load(key) {
    try { return JSON.parse((await AsyncStorage.getItem(`${space}.${key}`)) ?? "null"); } catch { return null; }
  },
  save: (key, value) => AsyncStorage.setItem(`${space}.${key}`, JSON.stringify(value)),
});
