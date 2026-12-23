// Run: node --experimental-strip-types --no-warnings src/lib/pasted.check.ts
import { attachable, leftBehind, sameChat } from "./pasted.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const files = ["image/png", "text/csv", "image/heic", "video/mp4", ""].map((type) => ({ type }));
const types = (pasted: boolean) => attachable(files, pasted).map((f) => f.type).join("|");
ok(types(true) === "image/png|image/heic", "a paste attaches only its images, in order");
ok(types(false) === "image/png|text/csv|image/heic|video/mp4|", "the picker attaches anything");

const says = (...t: string[]) => leftBehind(t.map((type) => ({ type })));
ok(says("image/png").includes("that image finished"), "one image left behind is an image");
ok(says("text/csv").includes("that file finished"), "a csv isn't called an image");
ok(says("image/png", "image/png").includes("those images finished"), "several images");
ok(says("image/png", "text/csv").includes("those files finished"), "a mix is files");

const at = (session: string | null, visit: number) => ({ session, visit });
ok(sameChat(at("a", 1), at("a", 1)), "still there");
ok(!sameChat(at("a", 1), at("b", 2)), "another chat");
ok(sameChat(at("a", 1), at("a", 3)), "away and back is the same chat");
ok(!sameChat(at("a", 1), at(null, 2)), "a new chat isn't the one you left");
ok(sameChat(at(null, 2), at("new", 2)), "a new chat getting its id is the same chat");
ok(!sameChat(at(null, 2), at("b", 3)), "leaving a new chat is leaving it");
