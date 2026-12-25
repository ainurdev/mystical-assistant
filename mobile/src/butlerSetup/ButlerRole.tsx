/* A chat that is there: made a Butler, or an ordinary chat again. */
import { View } from "react-native";
import type { Role, RoleOutcome, RoleReview } from "../../../shared/butlerSetup/index.ts";
import { Note } from "../projects/parts";
import { LinkRow } from "../profiles";
import { Button } from "../sidebar";
import type { ButlerSetups } from "./setup";
import { Buttons, Look, Said, Sheet, Stopped, useSteps } from "./steps";

export interface ButlerRoleProps {
  open: boolean; setups: ButlerSetups;
  nodeId: string; chatId: string;
  /** The desktop's name as the sidebar shows it. */
  desktop: string;
  /** What the button that opened this said. When the chat has that role already, the page says so. */
  to: Role;
  onClose: () => void;
  /** That chat changed, or may have: read the desktop's lists and the Butler's board again. */
  onChanged: (chat: { nodeId: string; chatId: string }) => void;
}

export function ButlerRole({ open, setups, nodeId, chatId, desktop, to, onClose, onChanged }: ButlerRoleProps) {
  const { step, look, yes } = useSteps<RoleReview, RoleOutcome>(setups, nodeId, open ? JSON.stringify([nodeId, chatId, to]) : null, () => setups.at(nodeId).reviewRole(chatId, to),
    setups.change, () => onChanged({ nodeId, chatId }));
  const on = step.k === "look" || step.k === "sending" || step.k === "after" ? step.review.desktop : desktop;
  return (
    <Sheet open={open} title={to === "butler" ? "Make this chat a Butler?" : "Stop being a Butler?"} on={on} sending={step.k === "sending" || step.k === "waiting"} onClose={onClose}>
      {step.k === "reading" ? <Note say>{`Asking ${desktop}…`}</Note>
        : step.k === "waiting" ? <Note say>{`${desktop} doesn't let this phone go on. Waiting to hear how the change ended…`}</Note>
        : step.k === "stopped" ? <Stopped problem={step.problem} desktop={on} onAgain={look} />
          : step.k === "after" ? <After review={step.review} outcome={step.outcome} onAgain={look} onClose={onClose} />
            : <Look desktop={on} project={step.review.projectName} chat={`${step.review.title}\nid …${chatId.slice(-6)}`} runs={step.review.runs} notes={step.review.notes}
                yes={to === "butler" ? "Make it a Butler" : "Make it an ordinary chat"} sending={step.k === "sending"} onYes={yes} onNo={onClose} />}
    </Sheet>
  );
}

const IS: Record<Role, string> = { butler: "a Butler", chat: "an ordinary chat" };

function After({ review: { desktop, title, to }, outcome, onAgain, onClose }: { review: RoleReview; outcome: RoleOutcome; onAgain: () => void; onClose: () => void }) {
  if (outcome.state === "unsure") return (
    <View>
      <Note say tone="care">{`${desktop}'s answer was lost, so it isn't known whether this was done. It was not sent again.`}</Note>
      <Note>{outcome.now ? `When this phone looked just now, the chat was still ${IS[outcome.now]}. The change may still arrive.` : "The chat couldn't be read either."}</Note>
      <Buttons><Button label="Look again" onPress={onAgain} /><Button primary label="Close" onPress={onClose} /></Buttons>
    </View>
  );
  const { heard, now, open } = outcome;
  return (
    <View>
      <Said>{now === null || now === to ? `“${title}” is ${IS[to]} on ${desktop} now.` : `${desktop} did this, and somebody changed it back right after.`}</Said>
      {!heard && <Note>The answer was lost, but the chat shows the change.</Note>}
      {now === null && <Note tone="care">{`${desktop} said so, but the chat couldn't be read after it.`}</Note>}
      {to === "chat" && open > 0 && <Note say tone="care">{`${open === 1 ? "A task was" : `${open} tasks were`} opened on its board just before. Nobody hears from ${open === 1 ? "it" : "them"} now. Look at the board on the desktop.`}</Note>}
      {to === "butler" && now === to && <Note>It does nothing new until you write to it.</Note>}
      <Buttons><Button primary label="Close" onPress={onClose} /></Buttons>
    </View>
  );
}

/** The way in, in a chat's own menu and at the end of a Butler's board. */
export function ButlerRoleRow({ isButler, first, disabled, onPress }: { isButler: boolean; first?: boolean; disabled?: boolean; onPress: (to: Role) => void }) {
  return <LinkRow first={first} disabled={disabled} label={isButler ? "Stop being a Butler" : "Make this chat a Butler"}
    sub={isButler ? "It works by itself again. You see what that means first." : "It hands work to other chats. You see what that means first."} onPress={() => onPress(isButler ? "chat" : "butler")} />;
}
