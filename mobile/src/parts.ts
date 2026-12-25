/**
 * What the app is built from: the connection and the phone's storage. src/dev/ makes the only
 * other set. There is one `node`, and whatever wraps it wraps it here, so the lists, the chats and
 * pairing always share a connection.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ReactNode } from "react";
import { nodeLink, type NodeLinkModule } from "../modules/node-link/index.ts";
import type { KeyValue } from "../../shared/sessions/index.ts";

export interface Parts {
  node: Pick<NodeLinkModule, "link" | "pairing"> & Partial<NodeLinkModule>;
  /** Ids, drafts and settings. Never a transcript, a code or a key. */
  storage: KeyValue;
  /** Development only: controls under the phone's settings. */
  tools?: () => ReactNode;
}

export const production: Parts = { node: nodeLink, storage: AsyncStorage };
