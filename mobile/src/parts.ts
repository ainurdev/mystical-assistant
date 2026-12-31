/**
 * What the app is built from: the connection and the phone's storage. src/dev/ makes the only
 * other set. There is one `node`, and whatever wraps it wraps it here, so the lists, the chats and
 * pairing always share a connection.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ComponentType, ReactNode } from "react";
import { nodeLink, terminalStreams, type NodeLinkModule } from "../modules/node-link/index.ts";
import { pictureClipboard, type PictureBoxProps } from "../modules/picture-paste/index.ts";
import { phoneMic } from "../modules/voice-mic/src/index.ts";
import type { FilePicker } from "./controls";
import type { PictureClipboard } from "./shell/paste.ts";
import { clearPicked, picker } from "./data/picker";
import type { ProposedChecked } from "../../shared/git/index.ts";
import type { KeyValue } from "../../shared/sessions/index.ts";
import type { TerminalStreams } from "../../shared/terminals/index.ts";
import type { SocketLike } from "../../shared/dictation/index.ts";
import type { VoiceParts } from "./voice/desk.ts";

export interface Parts {
  node: Pick<NodeLinkModule, "link" | "pairing"> & Partial<NodeLinkModule>;
  /** A terminal's live side. Null in an app whose native part doesn't have it: then none is opened or shown. */
  streams: TerminalStreams | null;
  /** Ids, drafts and settings. Never a transcript, a code or a key. */
  storage: KeyValue;
  /** The phone's own pickers. */
  picker: FilePicker;
  /** The phone's clipboard, read on a press only. Without it nothing offers to paste a picture. `Box` goes round the
   *  message's text field and tells of a Paste there that holds a picture. */
  clipboard?: PictureClipboard & { Box?: ComponentType<PictureBoxProps> };
  /** The phone's microphone and the way to ElevenLabs with a pass for one recording. Without it there is no voice input. */
  voice?: VoiceParts;
  /** Development only: takes a text in place of the phone's share menu, so none opens over the pretend desktops. */
  share?: (text: string) => unknown;
  /** Development only: controls under the phone's settings. */
  tools?: () => ReactNode;
  /** Development only: the pretend desktops have the safe writes that no real one has yet (shared/files/proposed.ts, shared/git/proposed.ts). */
  unreleased?: { git: ProposedChecked };
}

clearPicked();
export const production: Parts = { node: nodeLink, streams: terminalStreams, storage: AsyncStorage, picker, clipboard: pictureClipboard,
  ...(phoneMic ? { voice: { mic: phoneMic, socket: (url) => new WebSocket(url) as unknown as SocketLike } } : {}) };
