import { registerRootComponent } from "expo";
import { production, type Parts } from "./src/parts";
import { createApp } from "./src/shell/App";

// The one place pretend desktops can enter. A release build folds the condition to false and
// Metro then drops the require, so neither src/dev/ nor contract/ is in the bundle at all;
// `npm run check:production` proves it. A development build needs the flag too: without it
// you see what a user would.
let parts: Parts = production;
if (__DEV__ && process.env.EXPO_PUBLIC_MYSTICAL_MOCK === "1") {
  parts = (require("./src/dev/mock") as typeof import("./src/dev/mock")).mock;
}

registerRootComponent(createApp(parts));
