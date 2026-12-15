// First, so an error from the page's first moments is kept for Sentry and reports start (lib/crash.ts).
import { crash } from "./lib/crash";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/share-tech-mono/400.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
// FLINT's voice (lib/theme FLINT_DEFS): Geist for the UI, Geist Mono for code.
import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "./index.css";
import "./multi.css";
import "./team.css";
import "./agenttools.css";
import "./dataview.css";
import "./chatread.css";
import "./design.css";
import "./spine.css";
import "./project.css";
// Side-effect import: `beforeinstallprompt` fires once, before React mounts, so
// the listener has to be installed here rather than in the SETTINGS component.
import "./lib/installprompt";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./router";
import { watchStill } from "./lib/still";
import { queryClient } from "./lib/queries";
import { markStartup } from "./lib/reports";
import { guardPaste } from "./lib/middleclose";

markStartup("script loaded", false);   // every static import above has run

watchStill();
// A paste just after a middle-click closed a tab is the click's primary-selection
// paste landing on whatever slid under the pointer: dropped (lib/middleclose).
guardPaste(window);

// React's root callbacks: render errors, route errors (the router's error screen
// is a boundary) included. React's own console line is kept.
const toCrash = (err: unknown) => { console.error(err); crash(err); };
createRoot(document.getElementById("root")!, {
  onUncaughtError: toCrash,
  onCaughtError: toCrash,
  onRecoverableError: toCrash,
}).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
