// Lets plain Node load the dashboard's and the app's TypeScript, whose imports carry no
// extension: `./kinds` is tried as `./kinds.ts` when nothing answers to the bare name.
// Only for the generator and the checks; Metro and Vite resolve these by themselves.
//   node --import ./shared/themes/extless.mjs --test 'shared/themes/*.check.ts'
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (e) {
      if (!specifier.startsWith(".")) throw e;
      return next(`${specifier}.ts`, context);
    }
  },
});
