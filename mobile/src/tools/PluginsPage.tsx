/* Claude's plugins stay on the desktop: every route about them answers with the addresses they came
   from, which can hold a token (shared/tools/client.ts). So this page asks a desktop for nothing.
   It says so, and where to go. It takes no client on purpose. */
import { ON_THE_DESKTOP } from "../../../shared/tools/index.ts";
import { Note, OnTheDesktop, Page } from "./parts";

export interface PluginsPageProps {
  /** What to call it, with what sets it apart from another of the same name. */
  desktop: string;
  open: boolean; onClose: () => void;
}
export function PluginsPage({ desktop, open, onClose }: PluginsPageProps) {
  return (
    <Page open={open} title="Plugins" on={`On ${desktop}. For Claude`} step="plugins" onClose={onClose}>
      <Note>A plugin is somebody else's bundle for Claude: skills, commands, hooks that run as you, and MCP servers. Turn one on only if you trust who made it.</Note>
      <Note>{`This phone doesn't know which plugins ${desktop} has. It asked for nothing to show this page.`}</Note>
      <OnTheDesktop steps={[ON_THE_DESKTOP.plugins, ON_THE_DESKTOP.pluginInstall, ON_THE_DESKTOP.hooks]} />
    </Page>
  );
}
