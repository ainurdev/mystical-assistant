import { registerRootComponent } from "expo";
import { createApp } from "./src/shell/App";
import { modules, type AppModules } from "./src/modules";

// The one place sample data can enter. A release build folds the condition to false and
// Metro then drops the require, so src/dev/ isn't in the bundle at all;
// `npm run check:production` proves it. A development build needs the flag too: without it
// you see what a user would.
let used: AppModules = modules;
if (__DEV__ && process.env.EXPO_PUBLIC_MYSTICAL_FIXTURE === "1") {
  used = (require("./src/dev/fixture") as typeof import("./src/dev/fixture")).fixture;
}

registerRootComponent(createApp(used));
