/** Where a paired desktop's lessons are. No dependency, no platform API, nothing stored, and no lesson asked for. */
export { createLessons, type LessonsBook, type LessonsDesk, type LessonsView } from "./book.ts";
export type { LessonsProblem, Place } from "./client.ts";
export * from "./shelf.ts";
export * from "./words.ts";
