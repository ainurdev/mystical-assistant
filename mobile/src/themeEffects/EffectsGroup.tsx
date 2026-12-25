/* The desktop's CRT EFFECTS switches, for this phone only. */
import type { EffectKey, Effects } from "../../../shared/themeEffects/index.ts";
import { hasEffects } from "../../../shared/themeEffects/index.ts";
import type { ThemeFamily } from "../../../shared/themes";
import { Group, Label, PickRow } from "../sidebar";
import { useReducedMotion } from "./ThemeEffects";

const ROWS: { key: EffectKey; label: string; sub: string }[] = [
  { key: "scanlines", label: "Scanlines", sub: "Fine lines across the screen" },
  { key: "sweep", label: "Scan sweep", sub: "A slow band of light. It rests when you don't touch the screen" },
  { key: "glow", label: "Text glow", sub: "A soft glow on titles" },
];

/** Under the themes. `family` is the picked theme's; for one without effects there is nothing to set. */
export function EffectsGroup({ family, effects, onEffects }: { family: ThemeFamily; effects: Effects; onEffects: (e: Effects) => void }) {
  const less = useReducedMotion();
  if (!hasEffects(family)) return null;
  return (
    <>
      <Label>Aurora's effects</Label>
      <Group>
        {ROWS.map(({ key, label, sub }, i) => (
          <PickRow key={key} first={!i} kind="switch" label={label} on={effects[key]} onPress={() => onEffects({ ...effects, [key]: !effects[key] })}
            sub={key === "sweep" && less ? "Not moving, because this phone reduces motion" : sub} />
        ))}
      </Group>
    </>
  );
}
