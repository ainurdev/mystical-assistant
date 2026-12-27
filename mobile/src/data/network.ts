/* Whether the phone really is on another network: connected again after it had none, or from one kind to another. That is
   the only news that puts a new look at the desktops in the place of one under way (desktops.ts, `moved`).

   Not proof of it: the first word, a loss, a kind the system can't name, the same kind said again. Whether the internet can
   be reached doesn't count, a desktop at home needs none. Two Wi-Fi networks look the same from here, unless there was
   nothing in between. */
export interface NetworkWord { type?: string | undefined; isConnected?: boolean | undefined }
export interface Network {
  saw(word: NetworkWord): void;
  /** Once for each such change: whether there was one, and no loss since. */
  take(): boolean;
}
export function createNetwork(): Network {
  let at: string | null = null, moved = false;
  return {
    saw({ type, isConnected }) {
      const now = type === "NONE" ? "" : isConnected === true && type && type !== "UNKNOWN" ? type : null;
      if (now === null) return;
      if (now === "") moved = false; else if (at !== null && at !== now) moved = true;
      at = now;
    },
    take() { const was = moved; moved = false; return was; },
  };
}
