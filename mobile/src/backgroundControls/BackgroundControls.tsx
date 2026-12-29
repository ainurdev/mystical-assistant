/* Around one chat. It holds the page, so a row that scrolls away or is drawn anew doesn't take it along,
   and tells the rows' buttons which chat they are in. The rows stay #89's. */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { RunEvent } from "../../../shared/node/index.ts";
import type { BackgroundClient, CommandRef } from "../../../shared/backgroundControls/index.ts";
import { BackgroundPage } from "./BackgroundPage";
import { ManageBackground, type ManageBackgroundProps } from "./ManageBackground";

type Here = Pick<ManageBackgroundProps, "nodeId" | "project" | "chatId" | "may" | "onManage">;
const Ctx = createContext<Here | null>(null);

export interface BackgroundControlsProps {
  /** One for each desktop, kept, not made in a render. */
  client: BackgroundClient;
  /** The desktop's name, told apart from another one of that name. */
  desktop: string;
  chatId: string;
  /** Null until the chat is known: no button before that. */
  project: string | null;
  /** This phone may drive the chat: the chat's `access === "drive"`. */
  may: boolean;
  /** Changes when the chat's turn does. An open page then reads again. */
  news?: string;
  children: ReactNode;
}

export function BackgroundControls({ client, desktop, chatId, project, may, news, children }: BackgroundControlsProps) {
  const { nodeId } = client, [open, setOpen] = useState<CommandRef | null>(null);
  // This phone may not answer for it any more: what was read of it and its review go at once.
  if (open && !may) setOpen(null);
  const here = useMemo<Here>(() => ({ nodeId, project, chatId, may, onManage: setOpen }), [nodeId, project, chatId, may]);
  return (
    <Ctx.Provider value={here}>
      {children}
      {open?.nodeId === nodeId && open.chatId === chatId && <BackgroundPage client={client} desktop={desktop} command={open} news={`${may}/${news}`} onClose={() => setOpen(null)} />}
    </Ctx.Provider>
  );
}

/** For #89's `background` slot, under its own row. Nothing outside a `BackgroundControls`. */
export function ManageHere({ row, event }: { row: ManageBackgroundProps["row"]; event: RunEvent }) {
  const here = useContext(Ctx);
  return here && <ManageBackground {...here} row={row} event={event} />;
}
