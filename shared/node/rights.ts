/**
 * What this phone may do on one desktop, worked out from what the desktop said.
 *
 * For drawing only: the desktop decides again on every request (bridge/node_peer.py ALLOW,
 * bridge/dashboard/server.py _via_owns), and its refusal wins over anything here.
 * /node/info doesn't say whether this phone is a guest. It needn't: a guest is always
 * "run", and at "run" the two may do the same things.
 */
import { receivedChat } from "./received.ts";
import type { Chat, Level, NodeInfo } from "./wire.ts";

export interface Rights {
  level: Level;
  /** List and read the desktop's chats. Without it the app knows only the chats it made, by the ids it kept. */
  readChats: boolean;
  /** Which chats are busy, for badges. */
  seeRunning: boolean;
  /** Send, answer, steer and stop in chats this phone didn't make. */
  driveDesktopChats: boolean;
}

export function rights(info: Pick<NodeInfo, "level">): Rights {
  const admin = info.level === "admin";
  return { level: info.level, readChats: admin || info.level === "work", seeRunning: admin, driveDesktopChats: admin };
}

/** Made by this phone: its desktop won't ping for it, nor carry it on after a restart. */
export const madeHere = (chat: Pick<Chat, "origin">, deviceId: string): boolean => chat.origin === `node:${deviceId}`;

/** Why the composer and the cards of a chat are read only, or null when they aren't. "received": a teammate's, at every level. */
export function readOnly(chat: Pick<Chat, "origin" | "mirror">, deviceId: string, r: Rights): "received" | "level" | "other_machine" | null {
  if (receivedChat(chat)) return "received";
  if (madeHere(chat, deviceId)) return null;
  if (chat.mirror || (chat.origin ?? "").startsWith("mirror:")) return "other_machine";
  return r.driveDesktopChats ? null : "level";
}
