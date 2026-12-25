/** A project's docs, without React. No dependency but shared/node, and no platform API. */
export { createDocs, type AskReview, type Change, type DocsBook, type DocsDesk, type DocsOptions, type DocsView, type Draft, type OpenDoc, type Outcome, type Review } from "./book.ts";
export { createDocsClient, endsAccess, sameSource, type DocsClient, type DocsProblem, type DocsResult, type Source } from "./client.ts";
export { folderWrong, outdated, promptFor, unwritten, type Ask } from "./ask.ts";
export { linkOf, pageOf, passagesOf, placesOf, quoteFor, spansOf, textOf, wordsOf, type Block, type LinkTo, type Page, type Passages, type Span } from "./read.ts";
export { search, sections, SHELVES, shelvesIn, type Doc, type Section, type Shelf } from "./shelf.ts";
export { badPath, COMMENT_MAX, commentsOf, line, listedOf, plain, QUOTE_MAX, READ_MAX, type DocComment, type DocPage, type Listed } from "./wire.ts";
export * from "./words.ts";
