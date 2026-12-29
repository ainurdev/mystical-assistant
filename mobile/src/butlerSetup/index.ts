/* Making a Butler from the phone. The engine is shared/butlerSetup; how these go into the shell,
   line by line, is in contract/butlerSetup/README.md. */
export { createButlerSetups, localOf, type ButlerSetups } from "./setup";
export { NewButler, NewButlerButton, type NewButlerProps } from "./NewButler";
export { ButlerRole, ButlerRoleRow, type ButlerRoleProps } from "./ButlerRole";
