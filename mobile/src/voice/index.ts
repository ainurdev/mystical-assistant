/* Voice input: the microphone of the message box and of the cards. Wiring and rules: contract/dictation/README.md. */
export { createVoiceDesk, type VoiceDesk, type VoiceParts } from "./desk.ts";
export { PermissionVoice, QuestionVoice } from "./CardVoice";
export { MicButton, useBoxVoice, useVoice, VoiceProvider, VoiceStrip } from "./Voice";
export { VoicePage } from "./VoicePage";
