/**
 * The phone's microphone as shared/dictation wants one (recorder.ts Deps, mic.ts Host). Native code
 * opens it, hears and says when it was taken away; which of that ends a recording, and in what
 * words, is decided there and here, so both phones do the same.
 */
import type { Deps } from '../../../../shared/dictation/recorder.ts';

/** taken: a call, or an app that goes first. closed: the app was swiped away. */
export type Gone = 'taken' | 'broken' | 'closed';
export type Heard = { kind: 'sound'; bytes: Uint8Array } | { kind: 'gone'; why: Gone } | { kind: 'finish' };

/** What Kotlin and Swift both declare. */
export interface NativeVoiceMic {
  has(): boolean;
  allowed(): boolean;
  /** The system's own question, or its last answer once it no longer asks. */
  ask(): Promise<boolean>;
  open(): Promise<number>;
  /** All since the last time, in order. "onVoice" says when there is something. */
  take(id: number): Heard[];
  /** It may go on in another app: Android's notification, in these words. */
  keep(id: number, title: string, text: string, finish: string): void;
  close(id: number): void;
  delay(ms: number): Promise<void>;
  addListener(event: 'onVoice', heard: (e: { id: number }) => void): { remove(): void };
}

export interface PhoneMic {
  has(): boolean;
  allowed(): boolean;
  /** Rejects as an open microphone would, when the answer is no. */
  ask(): Promise<void>;
  /** `keep`: it goes on in another app from the moment `keep()` is called. */
  open: Deps['mic'];
  /** The one that is open, or just being opened, may go on in another app. Call it while this one is on the screen. */
  keep(): void;
  /** The notification's Finish. */
  onFinish: (() => void) | null;
  /** A timer that also runs while the app is off the screen. */
  after: Deps['after'];
}

const DENIED = 'Mystical may not use the microphone, so nothing is recorded. You can allow it in this phone’s settings for the app.';
const WHY: Record<Gone, string | undefined> = {
  taken: 'A call or another app took the microphone. The words so far are kept.',
  broken: undefined,      // the recorder's own words: it went away
  closed: 'The app was closed. The words so far are kept.',
};
const refused = (code?: string) => Object.assign(new Error(code), code === 'denied'
  ? { name: 'NotAllowedError', words: DENIED }
  : { name: 'NotReadableError', words: 'The microphone couldn’t be opened. A call or another app may be using it.' });

export function createPhoneMic(native: NativeVoiceMic): PhoneMic {
  let open: number | null = null, wanted = false;
  const keep = () => { if (open !== null) native.keep(open, 'Mystical is recording', 'Your voice goes into the message box. Tap to go back.', 'Finish'); };
  const mic: PhoneMic = {
    has: () => native.has(),
    allowed: () => native.allowed(),
    async ask() { if (!(await native.ask())) throw refused('denied'); },
    onFinish: null,
    async open(hear, gone) {
      let id = -1, over = false;
      wanted = false;
      const drain = () => {
        for (const e of native.take(id)) {
          if (over) return;
          if (e.kind === 'finish') mic.onFinish?.();
          else if (e.kind === 'gone') gone(WHY[e.why]);
          else {
            // A copy: the bytes may lie at an odd place, and the memory is native's.
            const pcm = new Int16Array(e.bytes.slice().buffer);
            let sum = 0;
            for (const v of pcm) sum += v * v;
            hear(pcm, pcm.length ? Math.min(1, Math.sqrt(sum / pcm.length) / 32768 * 6) : 0);
          }
        }
      };
      const listening = native.addListener('onVoice', (e) => { if (e.id === id) drain(); });
      const close = () => {
        if (over) return;
        over = true;
        listening.remove();
        if (open === id) open = null;
        native.close(id);
      };
      try { id = await native.open(); } catch (e) { over = true; listening.remove(); throw refused((e as { code?: string }).code); }
      open = id;
      if (wanted) keep();
      drain();      // what came before its number was known here
      return { close };
    },
    keep() { wanted = true; keep(); },
    after(ms, fn) {
      let on = true;
      void native.delay(ms).then(() => { if (on) fn(); }, () => {});
      return () => { on = false; };
    },
  };
  return mic;
}
