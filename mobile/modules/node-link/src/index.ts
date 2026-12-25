/** The phone's connection to its paired desktops: createMystical(nodeLink) in shared/node. */
import { createNodeLink } from './adapter.ts';
import native from './NodeLinkModule.ts';
import { createTerminalStreams } from './terminals.ts';

export const nodeLink = createNodeLink(native);
/** For createTerminalsClient(link, nodeId, terminalStreams) in shared/terminals. */
export const terminalStreams = createTerminalStreams(native);
export type { NodeLinkModule } from './adapter.ts';
