/** Data views and kept views, without React. No dependency but shared/node, and no platform API. */
export * from "./read.ts";
export * from "./words.ts";
export * from "./sheet.ts";
export * from "./plot.ts";
export * from "./place.ts";
export * from "./share.ts";
export * from "./wire.ts";
export * from "./book.ts";
export { createViewsClient, type ViewsClient, type ViewsProblem, type ViewsResult } from "./client.ts";
export { layoutFlow, nodePath, overdue, type BoardCol, type Card, type ChartEv, type Col, type DataEv, type DiffEv, type FlowEv, type FlowLayout, type KanbanEv, type Row, type StatsEv, type TableEv, type TimelineEv } from "./gen/dataview.ts";
export { commentSpans, diffLines, lines, pieces, splitRows, unifiedRows, type DiffFile, type Line } from "./gen/codediff.ts";
