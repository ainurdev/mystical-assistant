/* A chat on a paired desktop, for the shell's slots. The engine is shared/sessions; make one
   `createSessions({ app, storage })` outside render and give it to the provider:

     <SessionsProvider sessions={sessions}>
       <SidebarShell … onStart={startWith(sessions)} onRetry={sessions.retry}
         slots={{ chat: (at) => <ChatBody nodeId={at.ref.machine} chatId={at.ref.id} machineName={at.machine?.name} onOpenChat={…} />, … }} />
     </SessionsProvider>

   Needs what ../sidebar needs and nothing more. `storage` is AsyncStorage or expo-sqlite/kv-store. */
export { ChatBody, type CaretAt, type ChatBodyProps, type ChatExtras, type OpenedChat } from "./ChatBody";
export { LiveCard } from "./Cards";
export { Markdown } from "./Markdown";
export { SessionDetail } from "./SessionDetail";
export { SessionsProvider, useChatSession, useSessions } from "./context";
export { machineState, sidebarChat, startWith } from "./adapt";
