/**
 * What the app is made of. This is the integration point: the shell (src/shell) owns
 * navigation, safe areas and the theme, and knows nothing about desktops, sessions or
 * transport. Whoever brings a finished module plugs it in here, in `modules`.
 *
 * The slots carry ids and callbacks only. Data types belong to shared/, so there is no
 * second, competing description of a session here; a screen gets its data from the context
 * its own `Provider` sets up (for example the shared client over the node-link module).
 */
import type { ComponentType, ReactNode } from "react";
import { ChatUnavailable, NoDesktop } from "./shell/NoDesktop";

/** A chat is only known together with its desktop: two desktops may use the same id. */
export interface ChatRef {
  nodeId: string;
  chatId: string;
}

export interface HomeProps {
  /** Slides the chat over home. Home stays mounted, with its scroll place. */
  openChat(chat: ChatRef): void;
}

export interface ChatProps {
  chat: ChatRef;
  /** Same as the system back gesture. */
  back(): void;
}

export interface AppModules {
  /** The first screen: D · Sidebar. It draws its own top bar and pads itself with useSafeAreaInsets. */
  Home: ComponentType<HomeProps>;
  /** One chat, full screen over Home. Same rules. */
  Chat: ComponentType<ChatProps>;
  /** Wraps both, above navigation: clients, caches, stores. */
  Provider?: ComponentType<{ children: ReactNode }>;
}

/** The production app. Until pairing is integrated it truthfully has no desktop to show. */
export const modules: AppModules = { Home: NoDesktop, Chat: ChatUnavailable };
