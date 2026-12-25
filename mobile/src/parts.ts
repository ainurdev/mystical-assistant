/**
 * What the app is built from. The shell takes these and nothing else, so this file is where a
 * finished native module goes in, and src/dev/ is the only other place that makes a set.
 */
import type { ReactNode } from "react";
import type { Mystical } from "../../shared/node/index.ts";
import { phoneKeep, type Keep } from "./data/keep";

export interface Parts {
  /** The connection to paired desktops: `createMystical({ link, pairing })` over the native
   *  module. Null in a build that has none, which then truthfully shows no desktop. */
  app: Mystical | null;
  keep: Keep;
  /** Development only: controls under the phone's settings. */
  tools?: () => ReactNode;
}

export const production: Parts = { app: null, keep: phoneKeep() };
