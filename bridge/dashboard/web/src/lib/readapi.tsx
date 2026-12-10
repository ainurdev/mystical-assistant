import type { UseQueryOptions } from "@tanstack/react-query";
import { req } from "../api";
import { MdImage } from "../components/MdImage";
import { machineName } from "./agents";
import { useChatImageScope } from "./chatimages";
import { chatMachine } from "./machine";
import type { DataEv } from "./dataview";
import { main, rail } from "./queries";
import type { Ref } from "./refs";

// The dashboard's side of FileRef and SelectionPop, which are the same files in both apps.

export const useRefSession = (): string | null => useChatImageScope().session ?? null;

/** The machine a chat's files are on, by name, when it isn't this one (lib/machine): its
 *  files open there and are read from there, never on this computer's desktop. */
export const refMachine = (session: string | null): string | null => {
  const node = chatMachine(session);
  return node ? machineName(node) : null;
};

export const postRefs = async (session: string, addresses: string[]) =>
  (await req<{ refs: Record<string, Ref> }>("/local/chat/file-refs", { method: "POST", body: { session_id: session, addresses } })).refs;

export async function openOnComputer(session: string, address: string): Promise<string | null> {
  try {
    await req("/local/chat/open-file", { method: "POST", body: { session_id: session, address } });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Couldn't open it.";
  }
}

export const translateText = (session: string, text: string, context: string, target: string) =>
  req<{ from: string; text: string }>("/local/chat/translate", { method: "POST", body: { session_id: session, text, context, target } });

export const InlineImage = ({ address }: { address: string }) => <MdImage data-addr={address} alt={address.split("/").pop() ?? ""} />;

export const explainText = (session: string, text: string, context: string) =>
  req<{ text: string }>("/local/chat/explain", { method: "POST", body: { session_id: session, text, context } });

/** Keeps a view in the chat's project (bridge/saved_views); its id is how a tab finds it again. */
export async function saveView(session: string, view: DataEv): Promise<string> {
  const r = await req<{ ok?: boolean; id?: string }>("/local/chat/view-save", { method: "POST", body: { session_id: session, view } });
  return r.id ?? "";
}

/** A saved view; `session` and `chat` (its title now, null once gone) name the chat it was saved
 *  from, on one saved since the bridge kept that (bridge/saved_views). */
export type SavedView = { id: string; view: DataEv; session?: string; chat?: string | null };
export const listViews = (session: string) =>
  req<{ views: SavedView[] }>(`/local/saved-views?session=${encodeURIComponent(session)}`);

/** Every view a chat drew (its show_data events), saved or not: `seq` names it in the chat, and
 *  `saved` is the saved view that holds it ("" for none). bridge/saved_views.drawn. */
export type DrawnView = { seq: number; turn: string; at: number; view: DataEv; saved: string };
export const chatViews = (session: string) =>
  req<{ views: DrawnView[] }>("/local/chat/views", { method: "POST", body: { session_id: session } });

export const removeView = (session: string, id: string) =>
  req("/local/saved-views/delete", { method: "POST", body: { session_id: session, id } });

export async function sendFile(name: string, blob: Blob, caption: string): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  await req("/local/saved-views/send", { method: "POST", body: { name, caption, data: btoa(bin) } });
}

/** The design view's routes (bridge/multi_api.py _post_design). */
export const designCall = <T,>(session: string, path: string, body: Record<string, unknown> = {}) =>
  req<T>(`/local/chat/${path}`, { method: "POST", body: { session_id: session, ...body } });

export const uploadImage = async (session: string, data: string) =>
  (await req<{ path: string }>("/local/chat-images/upload", { method: "POST", body: { session_id: session, data } })).path;

/** Automations (bridge/automations.py). No session: they belong to you, not to a chat. */
export const autoCall = <T,>(path: string, body: Record<string, unknown> = {}) =>
  req<T>(`/local/automations/${path}`, { method: "POST", body });

/** The project's work: its tasks and this chat's plan (bridge/worklist.py, chatplan.py). */
export const workCall = <T,>(path: string, session: string | null, project: string | null | undefined, body: Record<string, unknown> = {}) =>
  req<T>(`/local/worklist/${path}`, { method: "POST", body: { session_id: session, project, ...body } });
export const workSources = async (session: string | null) =>
  (await req<{ sources: string[] }>(`/local/worklist/sources?session=${encodeURIComponent(session ?? "")}`)).sources;

// The panels' polled reads (WORK, DOCS, AUTO), as query options: the dashboard's go through its key module.
type Read<T> = UseQueryOptions<T, Error, T, readonly unknown[]>;
export const workRead = <T,>(session: string | null, project?: string | null) =>
  main.worklist({ session: session ?? "", project: project ?? "" }) as unknown as Read<T>;
export const docsRead = <T,>(session: string) =>
  ({ ...rail.docs({ session }), queryFn: () => designCall<T>(session, "docs") }) as unknown as Read<T>;
export const autoRead = <T,>() => rail.automations() as unknown as Read<T>;

/** How views read, kept by the bridge for every surface (bridge/saved_views.py prefs). */
export type ViewPrefs = { diff_mode: "unified" | "split" | "code" };
export const getViewPrefs = () => req<ViewPrefs>("/local/view-prefs");
export const setViewPrefs = (p: Partial<ViewPrefs>) => req<ViewPrefs>("/local/view-prefs", { method: "POST", body: p });
