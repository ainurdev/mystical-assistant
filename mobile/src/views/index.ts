/** Data views in a chat, and the views a project keeps. How to wire it: contract/views/README.md. */
export { ChatView, ViewsDetail, ViewsHost, type ViewsDetailProps, type ViewsHostProps } from "./Views";
export { createViewsBook, placeViews, stripViews, type Payload, type ViewsBook } from "../../../shared/views/index.ts";
