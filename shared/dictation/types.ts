/* What GET /local/dictation says (bridge/dictation.py state()). */

/** Voice to text (bridge/dictation.py). The key itself never comes back, only that there is one. */
export interface DictationSettings {
  enabled: boolean; live: boolean; language: string; vocabulary: string[];
  /** null is no limit. */
  monthly_minutes: number | null; daily_minutes: number | null; max_seconds: number | null;
  leave_out_fillers: boolean; clean_up: boolean;
  /** Voice messages to the Telegram bot become prompts. Missing on a bridge from before it. */
  telegram?: boolean;
  auto_send: boolean; voice_questions: boolean; voice_permissions: boolean;
  push_to_talk: string | null;
}
export interface DictationSpent { seconds: number; held: number; cap_seconds: number | null; cost: number; warn: boolean }
export interface DictationState {
  settings: DictationSettings; defaults: DictationSettings; key_set: boolean; key_hint?: string;
  /** It can record for another machine. Missing on one from before that. */
  lends?: boolean;
  /** Other machines are paired: a chat on one may have a key where this machine has none. */
  nodes?: boolean;
  usage: { today: DictationSpent; month: DictationSpent; room_seconds: number; bound_by: string; blocked: "daily" | "monthly" | null };
  languages: { id: string; label: string }[];
  prices: { live: number; batch: number; keyterms: number; clean_up: number; as_of: string };
  rate: number; ceiling_seconds: number;
  vocabulary_max: { terms: number; term_chars: number; all_chars: number };
}
