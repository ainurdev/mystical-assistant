import { queryOptions } from "@tanstack/react-query";
import { request } from "./api";
import { ChatImage } from "../components/ChatImage";
import { useChat } from "./chat";
import type { DataEv } from "./dataview";
import type { Ref } from "./refs";

// The Mini App's side of FileRef and SelectionPop, which are the same files in both apps.

export const useRefSession = (): string | null => useChat().sessionId ?? null;

/** The machine a chat's files are on when it isn't this one. The Mini App lists only this
 *  machine's chats. */
export const refMachine = (_session: string | null): string | null => null;

export const postRefs = async (session: string, addresses: string[]) =>
  (await request<{ refs: Record<string, Ref> }>("/api/chat/file-refs", { method: "POST", body: { session_id: session, addresses } })).refs;

export async function openOnComputer(session: string, address: string): Promise<string | null> {
  try {
    await request("/api/chat/open-file", { method: "POST", body: { session_id: session, address } });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Couldn't open it.";
  }
}

export const translateText = (session: string, text: string, context: string, target: string) =>
  request<{ from: string; text: string }>("/api/chat/translate", { method: "POST", body: { session_id: session, text, context, target } });

export const InlineImage = ({ address }: { address: string }) => <ChatImage address={address} alt={address.split("/").pop() ?? ""} />;

export const explainText = (session: string, text: string, context: string) =>
  request<{ text: string }>("/api/chat/explain", { method: "POST", body: { session_id: session, text, context } });

export async function saveView(session: string, view: DataEv): Promise<void> {
  await request("/api/chat/view-save", { method: "POST", body: { session_id: session, view } });
}

export const listViews = (session: string) =>
  request<{ views: { id: string; view: DataEv }[] }>(`/api/saved-views?session=${encodeURIComponent(session)}`);

export const removeView = (session: string, id: string) =>
  request("/api/saved-views/delete", { method: "POST", body: { session_id: session, id } });

export async function sendFile(name: string, blob: Blob, caption: string): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  await request("/api/saved-views/send", { method: "POST", body: { name, caption, data: btoa(bin) } });
}

/** The design view's routes (bridge/multi_api.py _post_design). */
export const designCall = <T,>(session: string, path: string, body: Record<string, unknown> = {}) =>
  request<T>(`/api/chat/${path}`, { method: "POST", body: { session_id: session, ...body } });

export const uploadImage = async (session: string, data: string) =>
  (await request<{ path: string }>("/api/chat-images/upload", { method: "POST", body: { session_id: session, data } })).path;

/** Automations (bridge/automations.py). No session: they belong to you, not to a chat. */
export const autoGet = <T,>() => request<T>("/api/automations");
export const autoCall = <T,>(path: string, body: Record<string, unknown> = {}) =>
  request<T>(`/api/automations/${path}`, { method: "POST", body });

/** The project's work: its tasks and this chat's plan (bridge/worklist.py, chatplan.py). */
export const workGet = <T,>(session: string | null, project?: string | null) =>
  request<T>(`/api/worklist?session=${encodeURIComponent(session ?? "")}&project=${encodeURIComponent(project ?? "")}`);
export const workCall = <T,>(path: string, session: string | null, project: string | null | undefined, body: Record<string, unknown> = {}) =>
  request<T>(`/api/worklist/${path}`, { method: "POST", body: { session_id: session, project, ...body } });
export const workSources = async (session: string | null) =>
  (await request<{ sources: string[] }>(`/api/worklist/sources?session=${encodeURIComponent(session ?? "")}`)).sources;

// The panels' polled reads (WORK, DOCS, AUTO), as query options.
export const workRead = <T,>(session: string | null, project?: string | null) =>
  queryOptions({ queryKey: ["/api/worklist", session ?? "", project ?? ""], queryFn: () => workGet<T>(session, project) });
export const docsRead = <T,>(session: string) =>
  queryOptions({ queryKey: ["/api/chat/docs", session], queryFn: () => designCall<T>(session, "docs") });
export const autoRead = <T,>() => queryOptions({ queryKey: ["/api/automations"], queryFn: () => autoGet<T>() });

/** How views read, kept by the bridge for every surface (bridge/saved_views.py prefs). */
export type ViewPrefs = { diff_mode: "unified" | "split" | "code" };
export const getViewPrefs = () => request<ViewPrefs>("/api/view-prefs");
export const setViewPrefs = (p: Partial<ViewPrefs>) => request<ViewPrefs>("/api/view-prefs", { method: "POST", body: p });
