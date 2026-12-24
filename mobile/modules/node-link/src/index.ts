/** The phone's connection to its paired desktops: createMystical(nodeLink) in shared/node. */
import { createNodeLink } from './adapter.ts';
import native from './NodeLinkModule.ts';

export const nodeLink = createNodeLink(native);
export type { NodeLinkModule } from './adapter.ts';
