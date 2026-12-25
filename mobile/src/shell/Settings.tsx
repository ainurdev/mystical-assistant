/* What this phone itself remembers and can change: its pairings and the look. */
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { THEMES, themeOf, type ThemeData } from "../../../shared/themes";
import { Group, Label, PickRow, useLook } from "../sidebar";
import type { LookPrefs } from "./look";

const FAMILIES: [ThemeData["family"], string][] = [["aurora", "Aurora"], ["claude", "Claude"], ["flint", "Flint"], ["pebble", "Pebble"], ["middle-earth", "Middle-earth"]];
/** "claude-ocean-light" -> "Ocean", as every theme of a family shares its display name. */
function nameOf(t: ThemeData, follow: boolean): string {
  const word = t.key.replace(/-light$/, "").replace(new RegExp(`^${t.family}-?`), "") || t.family;
  const name = word.charAt(0).toUpperCase() + word.slice(1);
  return follow || !t.twin ? name : `${name}, ${t.light ? "day" : "night"}`;
}

export function Settings({ look, onLook, desktops, archived, profiles, tools }: { look: LookPrefs; onLook: (l: LookPrefs) => void; desktops: ReactNode; archived?: ReactNode; profiles?: ReactNode; tools?: ReactNode }) {
  const { theme } = useLook();
  const inset = useSafeAreaInsets();
  // While it follows the phone, a pair is one choice.
  const offered = THEMES.filter((t) => !look.follow || !t.light || !t.twin);
  const on = (t: ThemeData) => t.key === look.theme || (look.follow && t.twin === look.theme);
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inset.bottom + 20 }}>
      {desktops}
      {!!archived && <><Label>Chats</Label>{archived}</>}
      {profiles}
      <Label>Look</Label>
      <Group>
        <PickRow first kind="switch" label="Follow the phone's day and night" sub="Themes made for one of them stay as they are" on={look.follow}
          onPress={() => onLook({ theme: look.follow ? theme.key : look.theme, follow: !look.follow })} />
      </Group>
      {FAMILIES.map(([family, label]) => (
        <View key={family}>
          <Label>{label}</Label>
          <Group radio label={`${label} themes`}>
            {offered.filter((t) => t.family === family).map((t, i) => {
              const { c } = themeOf(t.key);
              return <PickRow key={t.key} first={!i} on={on(t)} label={nameOf(t, look.follow)} onPress={() => onLook({ ...look, theme: t.key })}
                trail={<View style={{ flexDirection: "row", gap: 3, padding: 5, borderRadius: 6, backgroundColor: c.canvas }}>
                  {[c.acc, c.ask, c.info].map((x, n) => <View key={n} style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: x }} />)}
                </View>} />;
            })}
          </Group>
        </View>
      ))}
      {tools}
    </ScrollView>
  );
}
