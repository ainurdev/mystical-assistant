/* Only for a throwaway copy of the app: README, "Step 7". It takes the place of the whole app, so no
   node link, storage or pairing is in it. Every word is invented. */
import { registerRootComponent } from "expo";
import { useEffect, useState } from "react";
import { Button, Text, View } from "react-native";
import { ScreenRecovery } from "./src/screenRecovery";

const W = "ZQX-sentinel-7731", kinds = { plain: () => new Error(W), frozen: () => Object.freeze(new Error(W)), string: () => W };
const hows = ["render", "effect", "once"] as const;
type How = (typeof hows)[number];

// React Native gives a recovered error to console.warn as it got it, so here is where to see what it was given.
const warn = console.warn;
console.warn = (...given: unknown[]) => {
  const e = given[0];
  if (e instanceof Error && e.message.includes("able to recover")) {
    const c: unknown = e.cause;
    warn("ZQX-recovered-arrived");
    if ((c instanceof Error ? c.message : String(c)).includes(W)) warn("ZQX-recovered-holds-original");
  }
  warn(...given);
};

/** How often "once" still fails. Outside React, since React throws its first try away. */
let left = 0;
function Bad({ make, how }: { make: () => unknown; how: How }) {
  if (how === "render" || (how === "once" && left-- > 0)) throw make();
  useEffect(() => { if (how === "effect") throw make(); console.warn("ZQX-once-drawn"); }, [how, make]);
  return <Text>Drawn after all</Text>;
}
registerRootComponent(function Probe() {
  const [at, go] = useState("");
  useEffect(() => { console.error("ZQX-control-7731"); }, []);
  return <View style={{ flex: 1, paddingTop: 60 }}>
    {Object.entries(kinds).flatMap(([k, make]) => hows.map((how) => <View key={k + how}>
      <Button title={`${k} ${how}`} onPress={() => { left = 1; go(k + how); }} />
      {at === k + how && <ScreenRecovery kind="row" at={[k, how]} draw={() => <Bad make={make} how={how} />} />}
    </View>))}
  </View>;
});
