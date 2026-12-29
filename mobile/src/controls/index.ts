/* A chat's other controls for the phone: queue, search, files, and how it runs. They fill the
   slots ../sessions and ../sidebar leave open, and own no screen:

     const controls = createPhoneControls({ app: mystical, picker, queueTarget, holds, chatThere }); // once, outside render
     const sessions = createSessions({ app: controls.app, storage });              // controls.app, not mystical
     const extras = chatExtras(controls, { onReviewAgent: setAgentOf });          // ({ nodeId, chatId, to? }) => void

     <ChatBody … extras={extras} />
     const found = useTranscripts(controls, data);
     <SidebarShell … onSearch={found.onSearch} transcripts={found.transcripts} />
     <MessageSheet … message={targetOf(at.ref)} words={at.ref.target?.q ?? ""} />  // over a chat a search opened

     // Beside the chat, over `mystical`: controls.app refuses what this one is for.
     // `holding` is the one block round a write, page open or not, so the pages' onMoving and onTouching stay unused.
     const profiles = controls.holding(createProfilesClient(link, mystical.desktop(nodeId))); // shared/profiles, kept per desktop
     <AgentPage client={profiles} … chatId={chatId} start={to === undefined ? null : { id: to }} />
     <ProfilesPage client={profiles} … />

   `holds` is openHolds(…) of shared/profiles: what may not be sent, stored on the phone.
   Without `onReviewAgent` a chat can't change agent or login here, and the sheet says so. AgentPage
   is the one review for all of those, "None" from another Claude login included.
   Unpairing goes through `controls.app.forget`, which also drops staged files.
   `queueTarget` is queueTargetFrom(pins), with shared/projects' pinWorktrees(link) also under
   `mystical`. It says whether a chat's queued prompt is sure to run in that
   chat's own folder. Unless it answers "exact", nothing that can make one run leaves the phone.
   Needs shared/node as of 73070bfb.
   `picker` is native's: FilePicker in tray.ts. Without one no attach button is drawn. */
export { createPhoneControls, type PhoneControls } from "./phone.ts";
export { queueTargetFrom } from "./queue.ts";
export { useStore } from "./parts";
export { chatExtras, ComposerControls, StopNote } from "./ComposerControls";
export type { ModeView, Modes } from "./mode.ts";
export { targetOf, useTranscripts } from "./transcripts";
export { FindInChat, MessageSheet, MessageView, type ShowMessage } from "./Find";
export { QueueSheet } from "./QueueSheet";
export { RunSheet, type ReviewAgent } from "./RunSheet";
export { AttachSheet, SentFiles, StagedFiles } from "./Files";
export type { FilePicker, PickedFile, StagedFile, Tray, Trays } from "./tray.ts";
export type { FolderPins, Queue, QueueGuard, QueueTarget, QueueView } from "./queue.ts";
