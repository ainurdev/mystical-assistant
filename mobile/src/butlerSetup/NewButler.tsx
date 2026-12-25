/* A new Butler in one project of one desktop. It is made empty: the words typed for a new chat stay
   where they are, and the first message is the person's own, sent from the Butler's chat. */
import { View } from "react-native";
import type { MadeChat, NewOutcome, NewReview } from "../../../shared/butlerSetup/index.ts";
import { Note } from "../projects/parts";
import { Button } from "../sidebar";
import type { ButlerSetups } from "./setup";
import { Buttons, Look, Said, Sheet, Stopped, useSteps } from "./steps";

export interface NewButlerProps {
  open: boolean; setups: ButlerSetups;
  nodeId: string;
  /** The desktop's name as the sidebar shows it. */
  desktop: string;
  /** The project's key on that desktop. */
  project: string;
  /** The name of the worktree picked for the next chat, which a Butler doesn't take over. */
  worktree?: string | null;
  onClose: () => void;
  /** Go to the chat that was made. */
  onOpen: (made: MadeChat) => void;
  /** That desktop's lists changed, or may have: read them again. */
  onChanged: (nodeId: string) => void;
}

export function NewButler({ open, setups, nodeId, desktop, project, worktree, onClose, onOpen, onChanged }: NewButlerProps) {
  const { step, look, yes } = useSteps<NewReview, NewOutcome>(setups, nodeId, open ? JSON.stringify([nodeId, project]) : null, () => setups.at(nodeId).reviewNew(project), setups.create, () => onChanged(nodeId));
  const on = step.k === "look" || step.k === "sending" || step.k === "after" ? step.review.desktop : desktop;
  return (
    <Sheet open={open} title="New Butler" on={on} sending={step.k === "sending" || step.k === "waiting"} onClose={onClose}>
      {step.k === "reading" ? <Note say>{`Asking ${desktop}…`}</Note>
        : step.k === "waiting" ? <Note say>{`${desktop} doesn't let this phone go on. Waiting to hear how the change ended…`}</Note>
        : step.k === "stopped" ? <Stopped problem={step.problem} desktop={on} onAgain={look} />
          : step.k === "after" ? <After review={step.review} outcome={step.outcome} onClose={onClose} onOpen={(m) => { onClose(); onOpen(m); }} />
            : <Look desktop={on} project={step.review.projectName} chat="A new, empty one" runs={step.review.runs} notes={[...(worktree ? [`Not in the worktree ${worktree}, which you picked for your next chat. That pick stays as it is.`] : []), ...step.review.notes]} yes="Make the Butler" sending={step.k === "sending"} onYes={yes} onNo={onClose} />}
    </Sheet>
  );
}

function After({ review, outcome, onOpen, onClose }: { review: NewReview; outcome: NewOutcome; onOpen: (m: MadeChat) => void; onClose: () => void }) {
  const { desktop, projectName } = review;
  if (outcome.state === "unsure") return (
    <View>
      <Note say tone="care">{`${desktop}'s answer was lost, so it isn't known whether a Butler was made in ${projectName}. It was not sent again, and it may still arrive.`}</Note>
      <Note>{`Look at the chats of ${projectName} on ${desktop} before you make another.`}</Note>
      <Buttons><Button primary label="Close" onPress={onClose} /></Buttons>
    </View>
  );
  const { made } = outcome;
  if (outcome.state === "ordinary") return (
    <View>
      <Note say tone="care">{`${desktop} made an ordinary chat, not a Butler. It is empty and nothing was sent in it.`}</Note>
      <Note>{`It is “${made.title}”, id …${made.chatId.slice(-6)}. Archive it on the desktop if you don't want it.`}</Note>
      <Buttons><Button label="Go to the chat" onPress={() => onOpen(made)} /><Button primary label="Close" onPress={onClose} /></Buttons>
    </View>
  );
  return (
    <View>
      <Said>{`“${made.title}” is a Butler on ${desktop} now.`}</Said>
      {!outcome.heard && <Note>The answer was lost, but this new Butler is in the desktop's list.</Note>}
      {!outcome.seen && <Note tone="care">{`${desktop} said so, but its board couldn't be read just now.`}</Note>}
      {outcome.differs && <Note say tone="care">It runs on another profile, login or permission mode than you saw. Look at its settings before you write to it.</Note>}
      <Note>It is empty and does nothing until you write to it.</Note>
      <Buttons><Button label="Close" onPress={onClose} /><Button primary label="Go to the Butler" onPress={() => onOpen(made)} /></Buttons>
    </View>
  );
}

/** The way in, among a new chat's options. The words typed there stay unsent. */
export const NewButlerButton = ({ onPress }: { onPress: () => void }) => <Button label="Make a Butler instead" onPress={onPress} />;
