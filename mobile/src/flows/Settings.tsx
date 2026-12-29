/* How flows go on that desktop: which are offered, whether their steps start by themselves, and
   which steps are left out. They hold for every chat there, which the top says. */
import { View } from "react-native";
import { flowAbout, flowName, modeName, settingBlock, stepName, type FlowSettings, type SettingChange } from "../../../shared/flows/index.ts";
import { Group, Label, PickRow } from "../sidebar";
import { Cares, Note } from "./parts";
import type { Step } from "./Pages";

function Turn({ change, label, sub, first, desktop, onStep }: { change: SettingChange; label: string; sub?: string; first?: boolean; desktop: string; onStep: (x: Step) => void }) {
  const why = settingBlock(change);
  return <PickRow first={first} kind="switch" label={label} on={change.from} disabled={!!why} sub={[sub, why && `Only on ${desktop}. ${why}`].filter(Boolean).join("\n")} onPress={() => onStep({ at: "review", ask: { do: "setting", change } })} />;
}

export function Settings({ settings: s, desktop, onStep }: { settings: FlowSettings; desktop: string; onStep: (x: Step) => void }) {
  const to = { desktop, onStep };
  return (
    <>
      <Cares of={[`These hold for every chat on ${desktop}, not only for this one.`]} />
      <Group>
        <Turn {...to} first label="Flows" sub="Offer them there at all" change={{ key: "on", from: s.on, to: !s.on }} />
        <Turn {...to} label="Pick a flow as you type" sub="On the desktop only. The phone never guesses one." change={{ key: "autopick", from: s.autopick, to: !s.autopick }} />
        <Turn {...to} label="Start steps with a fresh context" change={{ key: "smartzone", from: s.smartzone, to: !s.smartzone }} />
      </Group>
      {s.flows.map((f) => (
        <View key={f.id}>
          <Label>{f.label || flowName(f.id)}</Label>
          <Note>{[flowAbout(f), `Its first prompt runs on ${f.run.model || "the chat's model"}${f.run.effort ? `, effort ${f.run.effort}` : ""}, mode ${f.run.mode ? modeName(f.run.mode) : "as the chat has it"}.`].filter(Boolean).join(" ")}</Note>
          <Group>
            <Turn {...to} first label="Offered" change={{ flow: f.id, key: "on", from: f.on, to: !f.on }} />
            {f.steps.length > 1 && <Turn {...to} label="Its next step starts by itself" change={{ flow: f.id, key: "next", from: f.next, to: !f.next }} />}
            {f.tickets !== undefined && <Turn {...to} label="Build in parts" sub="Each part in a chat of its own, some at the same time" change={{ flow: f.id, key: "tickets", from: f.tickets!, to: !f.tickets }} />}
            {f.approve !== undefined && <Turn {...to} label="Ask me before it builds the parts" change={{ flow: f.id, key: "approve", from: f.approve!, to: !f.approve }} />}
            {f.steps.filter((x) => !x.fixed).map((x) => <Turn {...to} key={x.step} label={`Step: ${stepName(x.step)}`} change={{ flow: f.id, key: "step", step: x.step, from: x.on, to: !x.on }} />)}
          </Group>
        </View>
      ))}
      <Note>A flow's model, mode and effort are changed on the desktop.</Note>
    </>
  );
}
